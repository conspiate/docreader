// 只读取本机 EPUB 的必要条目。保留章节顺序和常见排版，不运行书内脚本或加载网络资源。
const Epub = (() => {
  const decode = bytes => new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  function check(ok){
    if(!ok)throw new Error('EPUB 格式异常、文件过大或内容受保护');
  }
  // ZIP 条目校验，拒绝长度相同但内容损坏的书籍。
  const crcTable=Uint32Array.from({length:256},(_,value)=>{
    for(let n=0;n<8;n++)value=(value>>>1)^((value&1)?0xedb88320:0);
    return value;
  });
  function verified(data,expected){
    let crc=0xffffffff;
    for(const byte of data)crc=(crc>>>8)^crcTable[(crc^byte)&255];
    check(((~crc)>>>0)===expected);
    return data;
  }
  function archive(data){
    const v=new DataView(data), u16=i=>v.getUint16(i,true), u32=i=>v.getUint32(i,true);
    const files=new Map();
    let end=data.byteLength-22;
    const limit=Math.max(0,end-65535);
    while(end>=limit && (u32(end)!==0x06054b50||end+22+u16(end+20)!==data.byteLength))end--;
    check(end>=limit && u16(end+10)<=12000 && !u16(end+4));
    let pos=u32(end+16), budget=80*1024*1024;
    for(let i=0;i<u16(end+10);i++){
      check(pos+46<=end && u32(pos)===0x02014b50);
      const size=u16(pos+28);
      const name=decode(new Uint8Array(data,pos+46,size));
      files.set(name,pos);
      pos+=46+size+u16(pos+30)+u16(pos+32);
    }
    const get=async name=>{
      const p=files.get(name);
      check(p!==undefined && !(u16(p+8)&1));
      const method=u16(p+10), bytes=u32(p+20), size=u32(p+24), local=u32(p+42);
      check(u32(local)===0x04034b50 && size<=20*1024*1024 && (budget-=size)>=0);
      const off=local+30+u16(local+26)+u16(local+28);
      check(off+bytes<=end);
      const compressed=new Uint8Array(data,off,bytes);
      if(method===0){check(bytes===size);return verified(compressed,u32(p+16));}
      check(method===8);
      let inflate;
      try{inflate=new DecompressionStream('deflate-raw');}
      catch{throw new Error('请更新 Android 系统 WebView 以读取压缩 EPUB');}
      const reader=new Blob([compressed]).stream().pipeThrough(inflate).getReader();
      const result=new Uint8Array(size);
      let offset=0;
      try{
        while(true){
          const {done,value}=await reader.read();
          if(done)break;
          check(offset+value.length<=size);
          result.set(value,offset);offset+=value.length;
        }
      }finally{await reader.cancel();}
      check(offset===size);
      return verified(result,u32(p+16));
    };
    get.has=name=>files.has(name);
    return get;
  }
  function resolve(base,href){
    check(href && !/^(?:[a-z]+:|\/|\\)/i.test(href));
    const parts=base.split('/').slice(0,-1);
    for(const part of decodeURIComponent(href.split(/[?#]/)[0]).split('/')){
      if(part==='..'){check(parts.length);parts.pop();}
      else if(part && part!=='.')parts.push(part);
    }
    return parts.join('/');
  }
  function xml(data){
    const text=decode(data);
    check(!/<!ENTITY/i.test(text));
    const doc=new DOMParser().parseFromString(text.replace(/&nbsp;/g,'&#160;'),'application/xml');
    check(!doc.querySelector('parsererror'));
    return doc;
  }
  const allowed=new Set('h1 h2 h3 h4 h5 h6 p div section article aside blockquote pre code kbd ol ul li dl dt dd hr br b strong em i u sub sup small span ruby rt rp table caption thead tbody tfoot tr td th figure figcaption'.split(' '));
  const ignored=new Set('script style iframe object embed form audio video link meta template noscript'.split(' '));
  async function parse(data){
    const get=archive(data);
    const container=xml(await get('META-INF/container.xml'));
    const opf=container.getElementsByTagNameNS('*','rootfile')[0]?.getAttribute('full-path');
    check(opf);
    const book=xml(await get(opf)), items=new Map();
    for(const item of book.getElementsByTagNameNS('*','item')){
      items.set(item.getAttribute('id'),item.getAttribute('href'));
    }
    const output=document.createElement('div');
    const images=new Map();
    let count=0,nodes=0,imageBytes=0;
    for(const ref of book.getElementsByTagNameNS('*','itemref')){
      if(ref.getAttribute('linear')==='no')continue;
      const file=resolve(opf,items.get(ref.getAttribute('idref')));
      const chapter=xml(await get(file));
      const body=chapter.getElementsByTagNameNS('*','body')[0];
      check(body);
      const section=document.createElement('section');
      section.className='epub-chapter';
      output.append(section);
      count++;
      if(!body.querySelector('h1,h2,h3,h4')){
        const h=document.createElement('h2');
        h.textContent=chapter.querySelector('title')?.textContent.trim()||'第 '+count+' 章';
        section.append(h);
      }
      // 只重建允许的标签，不拷贝事件、内联样式和外部链接。
      const pending=[];
      function copy(src,dst,depth){
        check(depth<=100);
        for(const n of src.childNodes){
          check(++nodes<=300000);
          if(n.nodeType===3||n.nodeType===4){dst.append(n.data);continue;}
          if(n.nodeType!==1)continue;
          const tag=n.localName.toLowerCase();
          if(ignored.has(tag))continue;
          if(tag==='img'||tag==='image'){
            const img=document.createElement('img');
            img.alt=n.getAttribute('alt')||'插图';
            dst.append(img);pending.push([img,n.getAttribute('src')||n.getAttribute('href')||n.getAttribute('xlink:href')]);
            continue;
          }
          let target=dst;
          if(allowed.has(tag)){
            target=document.createElement(tag);
            dst.append(target);
          }
          copy(n,target,depth+1);
        }
      }
      copy(body,section,0);
      for(const [img,src] of pending){
        try{
          const path=resolve(file,src);
          const ext=path.split('.').pop().toLowerCase();
          check(['png','jpg','jpeg','gif','webp'].includes(ext));
          if(!images.has(path)){
            const buf=await get(path);
            let raw='';
            for(let i=0;i<buf.length;i+=8192)raw+=String.fromCharCode(...buf.subarray(i,i+8192));
            images.set(path,'data:image/'+(ext==='jpg'?'jpeg':ext)+';base64,'+btoa(raw));
          }
          imageBytes+=images.get(path).length;
          check(imageBytes<=80*1024*1024);
          img.setAttribute('src',images.get(path));
        }catch{img.replaceWith(document.createTextNode('［'+img.alt+'］'));}
      }
    }
    check(count>0);
    return output.innerHTML;
  }
  return {parse,archive};
})();
