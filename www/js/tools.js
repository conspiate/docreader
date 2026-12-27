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
  function clear(){cancel();resetNotes();CSS.highlights?.delete('reader-match');$('tool-body').replaceChildren();}
  function redraw(){CSS.highlights?.delete('reader-match');paintNotes();}
  function init(get,hide,notify){
    current=get;close=hide;toast=notify;
    document.addEventListener('selectionchange',selected);
    $('annotate').onpointerdown=e=>e.preventDefault();
    $('annotate').onclick=()=>{
      if(!selection)return;
      const note=selection;
      $('btn-outline').click();show('notes');
      editNote($('tool-body'),current(),note);
      getSelection().removeAllRanges();
    };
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
    if(doc.type==='pdf'){
      button(node('div',box,null,'tools'),doc.columns?'双栏阅读 · 切回整页':'整页阅读 · 拆分双栏',async()=>{
        await PdfView.toggleColumns();close();
      },'columns-button');
    }
    if(tab==='find')search(box,doc);
    if(tab==='marks')marks(box,doc);
    if(tab==='notes')notes(box,doc);
    if(tab==='pace'){
      Pace.flush();
      node('p',box,'本篇已读 '+Pace.label(Pace.total(doc.id))+' · 触碰屏幕即可暂停');
      const label=node('p',box);
      const slider=node('input',box);
      slider.type='range';slider.min=8;slider.max=160;slider.step=2;slider.value=Settings.get().speed;
      slider.setAttribute('aria-label','自动滚动速度');
      slider.oninput=()=>{label.textContent='每秒 '+slider.value+' 像素';};
      slider.oninput();
      button(node('div',box,null,'tools'),'开始滚动',()=>{
        Settings.set({speed:Number(slider.value)});
        close();Pace.start();
      },'action');
    }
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
        if(r)go(r);else{close();if(pdf&&m.page)PdfView.jump(m.page);else scrollTo(0,m.y);}
      });
      button(row,'删除',async()=>{
        if(!confirm('删除这个书签？'))return;
        await save(doc,'marks',list.filter((_,j)=>i!==j));show('marks');
      });
    });
  }
  let selection=null;
  function resetNotes(){
    selection=null;$('annotate').hidden=true;
    CSS.highlights?.delete('reader-notes');
  }
  function selected(){
    const sel=getSelection(),root=$('md-content');
    $('annotate').hidden=true;
    if(!current() || current().type==='pdf' || !sel.rangeCount || sel.isCollapsed ||
       !root.contains(sel.anchorNode)||!root.contains(sel.focusNode))return;
    const r=sel.getRangeAt(0);
    const pre=document.createRange();
    pre.selectNodeContents(root);pre.setEnd(r.startContainer,r.startOffset);
    const quote=r.toString();
    if(!quote.trim())return;
    selection={start:pre.toString().length,quote,body:'',page:0,y:scrollY,time:Date.now()};
    $('annotate').hidden=false;
  }
  function noteRange(idx,n){
    if(n.start<0||!n.quote||idx.text.slice(n.start,n.start+n.quote.length)!==n.quote)return null;
    return idx.range(n.start,n.start+n.quote.length);
  }
  function paintNotes(){
    if(!CSS.highlights)return;
    CSS.highlights.delete('reader-notes');
    if(!current()?.notes?.length || current().type==='pdf')return;
    const idx=index(), h=new Highlight();
    for(const n of current().notes){const r=noteRange(idx,n);if(r)h.add(r);}
    CSS.highlights.set('reader-notes',h);
  }
  function editNote(box,doc,n,at=-1){
    box.replaceChildren();
    node('blockquote',box,n.quote||'第 '+n.page+' 页');
    const input=node('textarea',box);
    input.rows=4;input.maxLength=10000;input.placeholder='写下想法，留空仅保存划线';input.value=n.body;
    const bar=node('div',box,null,'tools');
    button(bar,'保存',async()=>{
      const list=[...(doc.notes||[])],value={...n,body:input.value.trim()};
      if(!value.body&&!value.quote)return toast('请输入批注');
      if(at<0)list.unshift(value);else list[at]=value;
      await save(doc,'notes',list);paintNotes();show('notes');
    },'action');
    button(bar,'取消',()=>show('notes'));
    $('sheet-outline').scrollTop=0;
  }
  function notes(box,doc){
    const list=doc.notes||[],pdf=doc.type==='pdf';
    const bar=node('div',box,null,'tools');
    if(pdf)button(bar,'本页批注',()=>editNote(box,doc,{page:PdfView.curPage()||1,start:-1,quote:'',y:scrollY,time:Date.now(),body:''}));
    if(!pdf)node('p',box,'选中正文后，点「划线与批注」添加摘录。');
    if(!list.length){node('p',box,'暂无笔记');return;}
    button(bar,'导出 Markdown',async()=>{
      const lines=['# '+doc.title+' · 阅读笔记',''];
      for(const n of list){
        lines.push('## '+(n.page?'第 '+n.page+' 页 · ':'')+new Date(n.time).toLocaleString(),'');
        if(n.quote)lines.push('> '+n.quote.replace(/\n/g,'\n> '),'');
        if(n.body)lines.push(n.body,'');
      }
      await Backup.download(new Blob([lines.join('\n')],{type:'text/markdown;charset=utf-8'}),true,toast);
    },'action');
    list.forEach((n,i)=>{
      const row=node('div',box,null,'entry');
      button(row,n.quote.slice(0,90)||'第 '+n.page+' 页',()=>{
        const r=!pdf&&noteRange(index(),n);
        if(r)go(r);else{close();if(pdf&&n.page)PdfView.jump(n.page);else scrollTo(0,n.y);}
      });
      button(row,'编辑',()=>editNote(box,doc,n,i));
      button(row,'删除',async()=>{
        if(!confirm('删除划线及批注？'))return;
        await save(doc,'notes',list.filter((_,j)=>j!==i));paintNotes();show('notes');
      });
      if(n.body)node('p',box,n.body,'note-text');
    });
  }
  return {init,show,cancel,clear,redraw};
})();
