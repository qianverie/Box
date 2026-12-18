// Network responses are data. Never invoke a site's function or its decoded text.
const {parse}=require('acorn');
const MAX=1024*1024;
const invalid=()=>{throw Error('无法读取图片列表');};
function statements(text) {
  if(typeof text!=='string'||!text||text.length>MAX) invalid();
  return parse(text,{ecmaVersion:2022}).body;
}
function literal(node) {
  if(node?.type!=='Literal'||typeof node.value!=='string') invalid();
  return node.value;
}

// Read the string and dictionary arguments of a conventional packed script.
// Only static literals are used. The function body is always ignored.
function decode(input) {
  const body=statements(input);
  const outer=body[0]?.expression;
  if(body.length!==1||outer?.type!=='CallExpression'||outer.callee?.name!=='eval'||outer.arguments.length!==1) invalid();
  const call=outer.arguments[0];
  if(call.type==='Literal') return literal(call);
  if(call.type!=='CallExpression'||call.callee.type!=='FunctionExpression') invalid();
  const [source,base,count,words]=call.arguments;
  const text=literal(source),radix=base?.value,n=count?.value;
  if(!Number.isInteger(radix)||radix<2||radix>62||!Number.isInteger(n)||n<0||n>16384) invalid();
  if(words?.type!=='CallExpression'||words.callee.property?.name!=='split'||literal(words.arguments[0])!=='|') invalid();
  const values=literal(words.callee.object).split('|');
  const digits='0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let budget=MAX;
  return text.replace(/\b[a-zA-Z0-9]+\b/g,word=>{
    let at=0;
    for(const ch of word) {
      const digit=digits.indexOf(ch);
      if(digit<0||digit>=radix) return word;
      at=at*radix+digit;
      if(at>=n) return word;
    }
    const entry=values[at]||word;
    budget-=entry.length;
    if(budget<0) invalid();
    return entry;
  });
}

function listFrom(text,name) {
  const values=new Map();
  let rows;
  function assign(id,node) {
    if(id===name) {
      if(node?.type!=='ArrayExpression'||node.elements.length>4096) invalid();
      rows=node.elements.map(literal);
    } else if(node?.type==='Literal' && typeof node.value==='string') values.set(id,node.value);
  }
  function stringPart(node,item,index,depth=0) {
    if(depth>12) invalid();
    if(node?.type==='Identifier' && values.has(node.name)) return values.get(node.name);
    if(node?.type==='MemberExpression' && node.computed && node.object.name===name && node.property.name===index) return item;
    if(node?.type==='BinaryExpression'&&node.operator==='+') {
      const result=stringPart(node.left,item,index,depth+1)+stringPart(node.right,item,index,depth+1);
      if(result.length>8192) invalid();
      return result;
    }
    return literal(node);
  }
  for(const stmt of statements(text)) {
    if(stmt.type==='VariableDeclaration') {
      for(const def of stmt.declarations) if(def.init) assign(def.id.name,def.init);
    } else if(stmt.type==='ExpressionStatement'&&stmt.expression.type==='AssignmentExpression') {
      const {left,right}=stmt.expression;
      if(left.type==='Identifier') assign(left.name,right);
      else if(left.object?.name===name) invalid();
    } else if(stmt.type==='ForStatement' && rows) {
      // Some lists carry a common URL prefix/suffix. Extract the template,
      // never the site's loop condition, counter, or any calls.
      const body=stmt.body.type==='BlockStatement'?stmt.body.body:[stmt.body];
      if(body.length!==1) invalid();
      const expr=body[0].expression;
      if(expr?.operator!=='='||expr.left?.object?.name!==name||!expr.left.computed||!expr.left.property.name) invalid();
      let budget=MAX;
      rows=rows.map(row=>{
        const result=stringPart(expr.right,row,expr.left.property.name);
        budget-=result.length;
        if(budget<0) invalid();
        return result;
      });
    }
  }
  if(!rows?.length||rows.some(row=>row.length>8192||!/^https?:\/\//i.test(row))) return [];
  return rows;
}

function batchUrls(input) {
  try {return listFrom(decode(input),'d');} catch {return [];}
}

function inlineUrls(html) {
  for (const [,body] of String(html).matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    const text=body.trim();
    if(!text.includes('newImgs') && !text.startsWith('eval(')) continue;
    try {
      const rows=listFrom(text.startsWith('eval(')?decode(text):text,'newImgs');
      if(rows.length) return rows;
    } catch { /* Skip non-declarative page components. */ }
  }
  return [];
}

module.exports={batchUrls,inlineUrls};
