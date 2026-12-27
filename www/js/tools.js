// 按原文偏移定位，兼容仿生阅读拆分的文本节点。
const ReadingTools = (() => {
  const $ = id => document.getElementById(id);
  let current, close, toast, epoch = 0;
  function node(tag,parent,text,cls) {
    const el=document.createElement(tag);
    if(text!=null) el.textContent=text;
    if(cls) el.className=cls;
    parent.append(el);
    return el;
  }
  function button(parent,text,action,cls) {
    const b=node('button',parent,text,cls);
    b.type='button';
    b.onclick=async()=>{
      b.disabled=true;
      try {await action();} catch(e){toast(e.message||'操作失败');}
      finally{b.disabled=false;}
    };
    return b;
  }
  function index() {
    const root=$('md-content'), w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    const parts=[];
    let text='';
    for(let n;(n=w.nextNode());){
      if(!n.length || n.parentElement.closest('script,style')) continue;
      parts.push({n,start:text.length});
      text+=n.data;
    }
    function locate(pos){
      let lo=0,hi=parts.length;
      while(lo<hi){
        const mid=(lo+hi)>>1;
        if(parts[mid].start<=pos)lo=mid+1;else hi=mid;
      }
      return parts[lo-1];
    }
    function range(a,b){
      if(a<0||b>text.length||a>=b)return null;
      const x=locate(a),y=locate(b-1),r=document.createRange();
      r.setStart(x.n,a-x.start);r.setEnd(y.n,b-y.start);
      return r;
    }
    return {text,parts,range};
  }
  function go(r){
    close();
    if(!r)return;
    const rect=r.getClientRects()[0];
    if(rect)scrollBy(0,rect.top-innerHeight*.38);
    if(CSS.highlights)CSS.highlights.set('reader-match',new Highlight(r));
    const wrap=r.startContainer.parentElement.closest('.tbl-wrap,pre');
    if(wrap&&rect)wrap.scrollLeft+=rect.left-wrap.getBoundingClientRect().left-24;
  }
  function cancel(){epoch++;}
  function clear(){cancel();CSS.highlights?.delete('reader-match');$('tool-body').replaceChildren();}
  function redraw(){CSS.highlights?.delete('reader-match');}
  function init(get,hide,notify){
    current=get;close=hide;toast=notify;
    $('tool-tabs').onclick=e=>{if(e.target.dataset.tool)show(e.target.dataset.tool);};
  }
  function show(tab){
    cancel();
    const box=$('tool-body'),doc=current();
    if(!doc)return;
    $('sheet-outline').scrollTop=0;
    for(const b of $('tool-tabs').children){
      b.hidden=b.dataset.tool==='outline'&&doc.type==='pdf';
      b.setAttribute('aria-pressed',String(b.dataset.tool===tab));
    }
    box.replaceChildren();
    box.hidden=tab==='outline';
    $('outline-list').hidden=!box.hidden;
    if(tab==='find')search(box,doc);
    if(tab==='marks')marks(box,doc);
  }
  function search(box,doc){
    const form=node('form',box,null,'tools'),input=node('input',form);
    input.type='search';input.placeholder='在本文中搜索';input.maxLength=200;
    node('button',form,'查找','action').type='submit';
    const msg=node('p',box,doc.type==='pdf'?'扫描件可能没有可搜索的文字。':'支持跨仿生加粗片段查找。');
    const list=node('div',box);
    form.onsubmit=async e=>{
      e.preventDefault();input.blur();
      const token=++epoch,q=input.value.trim();
      list.replaceChildren();
      if(!q){msg.textContent='请输入关键词';return;}
      const pattern=new RegExp(q.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&'),'giu');
      let count=0;
      function collect(text,jump,prefix=''){
        pattern.lastIndex=0;
        for(let m;count<200&&(m=pattern.exec(text));){
          const a=m.index,b=a+m[0].length;
          button(node('div',list,null,'entry'),prefix+text.slice(Math.max(0,a-15),b+25),()=>jump(a,b));
          count++;
        }
      }
      try{
        if(doc.type==='pdf'){
          const pdf=PdfView.source();
          for(let i=1;pdf&&i<=pdf.numPages&&count<200;i++){
            msg.textContent='正在搜索第 '+i+' 页';
            const page=await pdf.getPage(i);
            const data=await page.getTextContent();
            if(token!==epoch)return;
            collect(data.items.map(t=>t.str||'').join(''),()=>{close();PdfView.jump(i);},'第 '+i+' 页 · ');
          }
        }else{
          const idx=index();collect(idx.text,(a,b)=>go(idx.range(a,b)));
        }
        msg.textContent=count===200?'仅显示前 200 处，请缩小搜索范围':'找到 '+count+' 处';
      }catch{if(token===epoch)msg.textContent='搜索失败，请重新打开文档';}
    };
  }
  async function save(doc,field,value){
    await Store.put({...doc,[field]:value});
    doc[field]=value;
  }
  function marks(box,doc){
    const list=doc.marks||[],pdf=doc.type==='pdf';
    const input=node('input',node('div',box,null,'tools'));
    input.placeholder='书签名称（可选）';input.maxLength=80;
    button(box,'添加当前位置',async()=>{
      let offset=-1,label='',page=0;
      const y=scrollY;
      if(pdf){page=PdfView.curPage()||1;label='第 '+page+' 页';}
      else{
        const idx=index(),point=document.caretRangeFromPoint?.(innerWidth/2,innerHeight*.38);
        const part=idx.parts.find(p=>p.n===point?.startContainer);
        if(part){offset=part.start+point.startOffset;label=idx.text.slice(offset,offset+28);}
      }
      await save(doc,'marks',[{label:input.value.trim()||label||'阅读位置',y,page,offset},...list]);
      show('marks');
    },'action');
    node('p',box,list.length?'共 '+list.length+' 个书签':'还没有书签');
    list.forEach((m,i)=>{
      const row=node('div',box,null,'entry');
      button(row,m.label,()=>{
        const r=!pdf&&m.offset>=0&&index().range(m.offset,m.offset+1);
        if(r)go(r);else{close();scrollTo(0,m.y);}
      });
      button(row,'删除',async()=>{
        if(!confirm('删除这个书签？'))return;
        await save(doc,'marks',list.filter((_,j)=>i!==j));show('marks');
      });
    });
  }
  return {init,show,cancel,clear,redraw};
})();
