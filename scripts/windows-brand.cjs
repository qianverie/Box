// Brand only the staged executable. The installed Electron runtime stays intact.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {NtExecutable, NtExecutableResource, Resource, Data} = require('resedit');
const {productName, version} = require('../package.json');

const fields = {
  CompanyName:productName, ProductName:productName, FileDescription:productName,
  InternalName:productName, OriginalFilename:productName+'.exe',
  FileVersion:version, ProductVersion:version,
};

function iconsOf(iconPath) {
  const icon = Data.IconFile.from(fs.readFileSync(iconPath));
  const sizes = icon.icons.map(i=>i.data.width);
  assert.ok(sizes.includes(16) && sizes.includes(256), 'Missing native Windows icon sizes');
  return icon.icons.map(item=>item.data);
}

function brandWindows(file, iconPath) {
  const exe=NtExecutable.from(fs.readFileSync(file));
  const resources=NtExecutableResource.from(exe);
  const groups=Resource.IconGroupEntry.fromEntries(resources.entries);
  const infos=Resource.VersionInfo.fromEntries(resources.entries);
  assert.ok(groups.length && infos.length,'Unexpected Electron Windows resources');
  const icons=iconsOf(iconPath);
  for (const {id,lang} of groups) {
    Resource.IconGroupEntry.replaceIconsForResource(resources.entries,id,lang,icons);
  }
  const [major,minor,patch,revision=0]=version.match(/\d+/g).map(Number);
  for (const info of infos) {
    info.setFileVersion(major,minor,patch,revision);
    info.setProductVersion(major,minor,patch,revision);
    for (const locale of info.getAllLanguagesForStringValues()) info.setStringValues(locale,fields);
    info.outputToResourceEntries(resources.entries);
  }
  resources.outputResource(exe);
  fs.writeFileSync(file,Buffer.from(exe.generate()));
}

function verifyWindowsBrand(file,iconPath) {
  const exe=NtExecutable.from(fs.readFileSync(file));
  const {entries}=NtExecutableResource.from(exe);
  const groups=Resource.IconGroupEntry.fromEntries(entries);
  const infos=Resource.VersionInfo.fromEntries(entries);
  assert.ok(groups.length && infos.length);
  for (const info of infos) {
    const locales=info.getAllLanguagesForStringValues();
    assert.ok(locales.length);
    for (const locale of locales) {
      const values=info.getStringValues(locale);
      for (const [key,expected] of Object.entries(fields)) assert.equal(values[key],expected,key);
    }
  }
  const expected=iconsOf(iconPath);
  for (const group of groups) {
    const actual=group.getIconItemsFromEntries(entries);
    assert.equal(actual.length,expected.length);
    for (let i=0;i<expected.length;i++) {
      // A zero byte in the group directory denotes a 256 px icon.
      assert.equal(actual[i].width || 256,expected[i].width);
      assert.equal(actual[i].height || 256,expected[i].height);
      assert.ok(Buffer.from(actual[i].bin).equals(Buffer.from(expected[i].bin)),'Icon pixels differ');
    }
  }
  return {name:productName,version,sizes:expected.map(icon=>icon.width)};
}

module.exports={brandWindows,verifyWindowsBrand};
