// 仅在本地提取可读内容。忽略宏、嵌入对象和外部关系，不直接插入来源文档的标记。
const WordReader = (() => {
  function check(ok) { if (!ok) throw Error('文档已损坏或不支持这种 Word 格式'); }
  const wide = new TextDecoder('utf-16le', {ignoreBOM:true});
  const latin = new TextDecoder('windows-1252');
  const view = b => new DataView(b.buffer,b.byteOffset,b.byteLength);
  const u16 = (b,i) => view(b).getUint16(i,true);
  const u32 = (b,i) => view(b).getUint32(i,true);
  const make = (parent,tag,text) => {
    const el=document.createElement(tag);
    if (text!=null) el.textContent=text;
    parent.append(el);
    return el;
  };

  // 复合文档目录。仅按名称读主文档流和表流，兼容小于 4096 字节的迷你流。
  function compound(b) {
    check(b.length>=512 && u32(b,0)===0xe011cfd0 && u32(b,4)===0xe11ab1a1);
    const size=2**u16(b,30), mini=2**u16(b,32);
    check([512,4096].includes(size) && mini===64);
    const count=Math.floor(b.length/size)-1, end=0xfffffffe;
    function sector(i) {
      check(i<count);
      return b.subarray((i+1)*size,(i+2)*size);
    }
    const fat=[], used=new Set(), nfat=u32(b,44);
    check(nfat<=count);
    function addFat(block,start,until) {
      for(let i=start;i<until && fat.length<nfat;i+=4) {
        const id=u32(block,i);
        check(!used.has(id)); used.add(id);
        fat.push(sector(id));
      }
    }
    addFat(b,76,512);
    let next=u32(b,68);
    for(let i=0;i<u32(b,72)&&fat.length<nfat;i++) {
      check(i<count);
      const part=sector(next);
      addFat(part,0,size-4);
      next=u32(part,size-4);
    }
    check(fat.length===nfat);
    function chain(id,length,small=false) {
      const chunks=[], seen=new Set(), step=small?mini:size;
      check(length<=b.length);
      let total=0;
      while(id!==end && total<length) {
        check(!seen.has(id) && id< (small?pool.length/mini:count));
        seen.add(id);
        const chunk=small?pool.subarray(id*mini,(id+1)*mini):sector(id);
        chunks.push(chunk); total+=chunk.length;
        id=small?u32(miniFat,id*4):u32(fat[Math.floor(id*4/size)],id*4%size);
      }
      check(total>=length || length===b.length);
      const out=new Uint8Array(Math.min(total,length));
      let offset=0;
      for(const chunk of chunks) {
        out.set(chunk.subarray(0,out.length-offset),offset);
        offset+=chunk.length;
      }
      return out;
    }
    const directory=chain(u32(b,48),b.length), streams=new Map();
    for(let i=0;i+128<=directory.length;i+=128){
      if(directory[i+66]!==2)continue;
      const len=u16(directory,i+64);
      check(len>=2 && len<=64);
      streams.set(wide.decode(directory.subarray(i,i+len-2)),i);
    }
    if(streams.has('EncryptedPackage'))throw Error('不支持加密的 Word 文档');
    const pool=chain(u32(directory,116),u32(directory,120));
    const miniFat=chain(u32(b,60),u32(b,64)*size);
    return name=>{
      const i=streams.get(name); check(i!=null);
      const length=u32(directory,i+120);
      return chain(u32(directory,i+116),length,length<4096);
    };
  }

  // MS-DOC 的 CLX 片段表按字符位置排列。只取正文，排除页眉、脚注和批注流。
  function legacy(bytes,root) {
    const stream=compound(bytes), doc=stream('WordDocument');
    check(u16(doc,0)===0xa5ec && u16(doc,2)>=0xc1);
    const flags=u16(doc,10);
    if(flags&0x8100)throw Error('不支持加密的 Word 文档');
    const table=stream(flags&0x200?'1Table':'0Table');
    const chars=u32(doc,76);
    let p=u32(doc,418);
    const end=p+u32(doc,422);
    check(end<=table.length && chars<=doc.length);
    while(p<end && table[p]===1)p+=3+u16(table,p+1);
    check(table[p]===2);
    const length=u32(table,p+1), pieces=(length-4)/12;
    p+=5;
    check(Number.isInteger(pieces)&&pieces>=1&&p+length<=end);
    let cursor=0;
    const chunks=[];
    for(let i=0;i<pieces && cursor<chars;i++){
      const a=u32(table,p+i*4), z=Math.min(chars,u32(table,p+(i+1)*4));
      const fc=u32(table,p+4*(pieces+1)+i*8+2);
      const compressed=!!(fc&0x40000000);
      const start=(fc&0x3fffffff)/(compressed?2:1), stop=start+(z-a)*(compressed?1:2);
      check(a===cursor && z>=a && stop<=doc.length && Number.isInteger(start));
      chunks.push((compressed?latin:wide).decode(doc.subarray(start,stop)));
      cursor=z;
    }
    check(cursor===chars);
    const text=chunks.join('').replace(/\x13[^\x14\x15]*(?:\x14|\x15)/g,'')
      .replace(/[\x00-\x06\x08\x0e-\x1f]/g,'').replace(/[\v\f]/g,'\r');
    check(text.length<=12000000);
    for(const line of text.split(/\r|\n/)){
      // 简单表格以单元格标记分列，连续两个标记结束一行。
      // 空格、合并单元格等可能造成歧义，列数不同就回退到顺序文本。
      const rows=line.split('\x07\x07');
      if(!rows.at(-1))rows.pop();
      const cells=rows.map(row=>row.split('\x07'));
      if(line.endsWith('\x07\x07') && cells[0]?.length>1 &&
        cells.every(row=>row.length===cells[0].length)){
        const table=make(root,'table');
        for(const row of cells){
          const tr=make(table,'tr');
          for(const value of row)make(tr,'td',value);
        }
      }else{
        for(const row of rows){
          const value=row.replace(/\x07+/g,'　').trim();
          if(value)make(root,'p',value);
        }
      }
    }
  }

  async function modern(data,root) {
    const get=Epub.archive(data);
    async function xml(file){
      const raw=await get(file);
      const source=(raw[0]===255?wide:new TextDecoder()).decode(raw);
      check(!/<!DOCTYPE|<!ENTITY/i.test(source));
      const result=new DOMParser().parseFromString(source,'application/xml');
      check(!result.querySelector('parsererror'));
      return result;
    }
    const main=await xml('word/document.xml');
    const all=(n,tag)=>Array.from(n.getElementsByTagNameNS('*',tag));
    const child=(n,tag)=>n&&Array.from(n.children).find(c=>c.localName===tag);
    const attr=(n,key='val')=>n?.getAttribute('w:'+key)??n?.getAttribute(key);
    const styles=new Map(), images=new Map();
    if(get.has('word/styles.xml')){
      for(const s of all(await xml('word/styles.xml'),'style')){
        const level=attr(child(child(s,'pPr'),'outlineLvl'));
        const name=attr(child(s,'name'))||'';
        const num=level!=null?Number(level)+1:Number(name.match(/(?:heading|标题)\s*(\d)/i)?.[1]);
        if(num>=1&&num<=9)styles.set(attr(s,'styleId'),Math.min(4,num));
      }
    }
    if(get.has('word/_rels/document.xml.rels')){
      for(const rel of all(await xml('word/_rels/document.xml.rels'),'Relationship')){
        const src=rel.getAttribute('Target')||'';
        if(!rel.hasAttribute('TargetMode') && /^media\/[^/\\]+\.(?:png|jpe?g|gif|webp)$/i.test(src))
          images.set(rel.getAttribute('Id'),'word/'+src);
      }
    }
    const pending=[];
    let budget=160000;
    function render(src,dst,depth=0) {
      check(depth<100);
      for(const n of src.children){
        check(--budget>0);
        const tag=n.localName;
        let el=dst;
        if(tag==='p'){
          const props=child(n,'pPr'), style=attr(child(props,'pStyle'))||'';
          const level=styles.get(style)||Number(style.match(/^Heading([1-4])$/i)?.[1]);
          el=make(dst,level?'h'+level:'p');
          if(child(props,'numPr'))el.append('• ');
        }else if(tag==='tbl')el=make(dst,'table');
        else if(tag==='tr')el=make(dst,'tr');
        else if(tag==='tc'){
          el=make(dst,'td');
          const span=Number(attr(child(child(n,'tcPr'),'gridSpan')));
          if(span>1&&span<128)el.colSpan=span;
        }else if(tag==='r'){
          const props=child(n,'rPr');
          for(const [name,html] of [['b','strong'],['i','em'],['u','u'],['strike','s']]){
            const property=child(props,name);
            if(property&&!['0','false','none'].includes(attr(property)))el=make(el,html);
          }
        }else if(tag==='t'){dst.append(n.textContent);continue;}
        else if(tag==='br'||tag==='cr'){make(dst,'br');continue;}
        else if(tag==='tab'){dst.append('　');continue;}
        else if(tag==='drawing'){
          const src=images.get(all(n,'blip')[0]?.getAttribute('r:embed'));
          if(src)pending.push([make(dst,'img'),src]);
          continue;
        }else if(!['hyperlink','sdt','sdtContent','ins','smartTag','customXml','fldSimple'].includes(tag))continue;
        render(n,el,depth+1);
      }
    }
    const body=all(main,'body')[0];check(body);
    render(body,root);
    for(const [img,file] of pending){
      try{
        const bytes=await get(file);
        let raw='';
        for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
        img.src='data:image/'+file.split('.').pop().toLowerCase().replace(/^jpg$/,'jpeg')+';base64,'+btoa(raw);
        img.alt='文档插图';
      }catch{img.replaceWith('［插图未加载］');}
    }
  }
  async function parse(data){
    const bytes=new Uint8Array(data),root=document.createElement('div');
    check(bytes.length>=32 && bytes.length<=100*1024*1024);
    if(u32(bytes,0)===0x04034b50)await modern(data,root);
    else legacy(bytes,root);
    if(!root.textContent.trim()&&!root.querySelector('img'))throw Error('未找到可阅读的 Word 正文');
    return root.innerHTML;
  }
  return {parse};
})();
