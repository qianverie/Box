// npm run icons — compile the existing navigation mark for each native size.
const {app, BrowserWindow} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const sizes = [16,20,24,32,40,48,64,96,128,256];
const out = path.join(__dirname,'../build');
const profile = fs.mkdtempSync(path.join(os.tmpdir(),'interlude-icons-'));
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.disableHardwareAcceleration();

function rasterize(mark, dimensions) {
  return dimensions.map(size => {
    const hi = document.createElement('canvas');
    hi.width = hi.height = Math.max(size,256);
    const ctx = hi.getContext('2d');
    ctx.scale(hi.width/64,hi.height/64);
    const tile = new Path2D('M2 2H62V50L50 62H2Z');
    ctx.fillStyle = '#0b0b0c';
    ctx.fill(tile);
    ctx.lineWidth = size <= 24 ? 1.6 : .75;
    ctx.strokeStyle = '#777777';
    ctx.stroke(tile);
    ctx.fillStyle = '#f3f2ed';
    ctx.translate(13,12);
    // Keep the center gap visible at one physical pixel in the system tray.
    const gap = Math.max(0,32/size-1.2);
    mark.split(/(?=M)/).forEach((plane,index)=>{
      ctx.save();
      ctx.translate(0,index ? gap : -gap);
      ctx.fill(new Path2D(plane));
      ctx.restore();
    });
    const small = document.createElement('canvas');
    small.width = small.height = size;
    const context = small.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(hi,0,0,size,size);
    return small.toDataURL('image/png').split(',')[1];
  });
}

function ico(images) {
  const header = Buffer.alloc(6+16*images.length);
  header.writeUInt16LE(1,2);
  header.writeUInt16LE(images.length,4);
  let offset = header.length;
  images.forEach((png,i)=>{
    const start=6+16*i;
    header[start]=header[start+1]=sizes[i]%256;
    header.writeUInt16LE(1,start+4);
    header.writeUInt16LE(32,start+6);
    header.writeUInt32LE(png.length,start+8);
    header.writeUInt32LE(offset,start+12);
    offset+=png.length;
  });
  return Buffer.concat([header,...images]);
}

app.whenReady().then(async()=>{
  const {interludeMark} = await import('../src/core/entrance.mjs');
  const win = new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  await win.loadURL('about:blank');
  const args = JSON.stringify([interludeMark,[...sizes,512]]);
  const data = await win.webContents.executeJavaScript('('+rasterize.toString()+')(...'+args+')');
  const images = data.map(s=>Buffer.from(s,'base64'));
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'icon.png'),images.pop());
  fs.writeFileSync(path.join(out,'tray.png'),images[0]);
  fs.writeFileSync(path.join(out,'icon.ico'),ico(images));
  console.log('Interlude icons built:',sizes.join(', '),'and 512 px');
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
