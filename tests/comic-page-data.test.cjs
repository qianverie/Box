const {test}=require('node:test');
const assert=require('node:assert/strict');
const {batchUrls,inlineUrls}=require('../electron/services/comicPageData.cjs');

const first='https://images.invalid/a.jpg';
const batch=source=>'eval('+JSON.stringify(source)+');';
const table="eval(function(p,a,c,k,e,d){throw Error('not executed')}('0 1=[\"https://2.3/4.5\"];',6,6,'var|newImgs|images|invalid|a|jpg'.split('|'),0,{}))";

test('read static lists and dictionary literals without invoking site code',()=>{
  assert.deepEqual(inlineUrls('<script>'+table+'</script>'),[first]);
  assert.deepEqual(inlineUrls('<script>var newImgs=[\''+first+'\'];</script>'),[first]);
  assert.deepEqual(batchUrls(batch("var pix='https://images.invalid/',d=['a.jpg'];for(let i=0;i<d.length;i++){d[i]=pix+d[i];}")),[first]);
  assert.deepEqual(batchUrls(batch("var d=['"+first+"'];")),[first]);
});

test('unsupported operations, malformed lists, excessive input and non-web URLs fail closed',()=>{
  for(const source of ['var d=[getPage()]','var d=[1]','var d=["file:///tmp/invalid"]','var d=[null]',
      'var d=["https://images.invalid/"];for(;;){d[i]=compute(d[i])}', ' '.repeat(1024*1024+1)]) {
    assert.deepEqual(batchUrls(batch(source)),[]);
  }
  assert.deepEqual(batchUrls('eval(makePages())'),[]);
  assert.deepEqual(inlineUrls('<script>const newImgs=[page()]</script>'),[]);
});
