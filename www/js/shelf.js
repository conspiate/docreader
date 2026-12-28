// 同一份文档可显示在多个分区。仅缓存书架元数据，切换布局时无需重新读取正文。
const Shelf = (() => {
  const $ = id => document.getElementById(id);
  const layoutKey='dr.shelf.layout';
  let layout=localStorage.getItem(layoutKey)==='grid'?'grid':'list';
  let books=[], recent=false, open, toast, size, relative, epoch=0, selected, editing;
  const folded=new Set();
  function make(parent,tag,cls,text){
    const el=document.createElement(tag);
    if(cls)el.className=cls;
    if(text!=null)el.textContent=text;
    parent.append(el);
    return el;
  }
  function button(parent,cls,label,action){
    const el=make(parent,'button',cls,label);
    el.type='button';el.onclick=action;
    return el;
  }
  function init(onOpen,notify,formatSize,formatRelative){
    open=onOpen;toast=notify;size=formatSize;relative=formatRelative;
    $('history').onclick=()=>{recent=!recent;render();};
    $('all-books').onclick=()=>{recent=false;render();};
    for(const mode of ['grid','list']){
      $(mode+'-view').onclick=()=>{
        layout=mode;
        localStorage.setItem(layoutKey,mode);
        render();
      };
    }
    $('tag-add').onclick=addTag;
    $('tag-name').onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing){e.preventDefault();addTag();}
    };
    $('tag-cancel').onclick=()=>$('tag-editor').close();
    $('tag-delete').onclick=async()=>{
      if(!editing||!confirm('从书库删除《'+editing.title+'》及其全部书签与笔记？所有分区都会移除这份文档。'))return;
      const id=editing.id;
      await Store.del(id);
      Store.clearPos(id);localStorage.removeItem(Pace.key(id));
      $('tag-editor').close();
      await refresh();toast('已删除');
    };
    $('tag-form').onsubmit=async e=>{
      e.preventDefault();
      if(!addTag())return;
      const tags=Array.from(selected), id=editing.id;
      try{
        await Store.setTags(id,tags);
        $('tag-editor').close();
        for(const t of tags)folded.delete(t);
        folded.delete(null);
        await refresh();
        toast(tags.length?'标签已保存':'已移至未分类');
      }catch(err){$('tag-hint').textContent=err.message;}
    };
  }
  function tagsOfAll(){return [...new Set(books.flatMap(d=>d.tags))].sort((a,b)=>a.localeCompare(b,'zh-CN'));}
  function options(){
    const box=$('tag-options');box.replaceChildren();
    for(const t of new Set([...tagsOfAll(),...selected])){
      const b=button(box,'tag-chip',t,()=>{
        if(selected.has(t))selected.delete(t);
        else if(selected.size<24)selected.add(t);
        else {$('tag-hint').textContent='单份文档最多 24 个标签';return;}
        b.setAttribute('aria-pressed',String(selected.has(t)));
      });
      b.setAttribute('aria-pressed',String(selected.has(t)));
    }
  }
  function addTag(){
    const field=$('tag-name'), label=field.value.trim();
    if(!label)return true;
    if(label==='未分类'||label.length>32){$('tag-hint').textContent='请换一个 32 字符以内的标签名';return false;}
    if(selected.size>=24&&!selected.has(label)){$('tag-hint').textContent='单份文档最多 24 个标签';return false;}
    selected.add(label);field.value='';options();
    $('tag-hint').textContent='已选 '+selected.size+' 个标签，点保存生效。';
    return true;
  }
  function edit(doc){
    editing=doc;selected=new Set(doc.tags);
    $('tag-book').textContent=doc.title+'.'+doc.type;
    $('tag-name').value='';
    $('tag-hint').textContent='可多选。取消所有标签后，文档会回到未分类。';
    options();$('tag-editor').showModal();
  }
  function card(box,d){
    const pct=Math.round((Store.pos(d.id)?.progress||0)*100);
    const el=make(box,'div','doc-item');
    el.dataset.kind=d.type;
    const main=button(el,'doc-open','',()=>open(d.id));
    main.title=d.title+'.'+d.type;
    const icon=make(main,'span','file-icon');
    make(icon,'span','file-ext',d.type.toUpperCase());
    const title=make(main,'span','doc-main');
    make(title,'span','doc-title',d.title);
    const time=Pace.total(d.id),date=d.lastOpened||d.addedAt;
    const detail=size(d.size)+(time?' · 已读 '+Pace.label(time):'')+(pct?' · '+pct+'%':'');
    make(title,'span','doc-info',detail);
    const meta=make(main,'span','doc-date');
    make(meta,'span','',new Date(date).toLocaleDateString('zh-CN'));
    make(meta,'span','doc-recent',d.lastOpened?relative(date):'未读');
    if(pct)make(main,'span','book-progress').style.width=pct+'%';
    const more=button(el,'edit-book','⋯',()=>edit(d));
    more.title='标签与删除';
    more.setAttribute('aria-label','管理《'+d.title+'》的标签或删除文档');
  }
  function group(container,name,docs){
    const section=make(container,'section','shelf-section');
    const title=button(section,'group-head','',()=>{
      if(folded.has(name))folded.delete(name);else folded.add(name);
      body.hidden=folded.has(name);
      title.setAttribute('aria-expanded',String(!body.hidden));
    });
    make(title,'span','folder');
    make(title,'span','group-label',name??'未分类');
    make(title,'span','group-count',docs.length);
    title.setAttribute('aria-expanded',String(!folded.has(name)));
    const body=make(section,'div','book-group');
    body.hidden=folded.has(name);
    for(const d of docs)card(body,d);
  }
  function render(){
    const root=$('doc-list');root.replaceChildren();root.dataset.layout=layout;
    for(const mode of ['grid','list'])$(mode+'-view').setAttribute('aria-pressed',String(mode===layout));
    $('history').setAttribute('aria-pressed',String(recent));
    $('all-books').setAttribute('aria-pressed',String(!recent));
    $('book-count').textContent='共 '+books.length+' 份文档';
    $('read-total').textContent='累计阅读 '+Pace.label(books.reduce((sum,d)=>sum+Pace.total(d.id),0));
    $('empty-state').hidden=books.length>0||recent;
    if(recent){
      const list=books.filter(d=>d.lastOpened).sort((a,b)=>b.lastOpened-a.lastOpened);
      if(!list.length)make(root,'p','empty','暂无阅读记录');
      else for(const d of list)card(root,d);
      root.classList.add('book-group');return;
    }
    root.classList.remove('book-group');
    const groups=new Map();
    for(const d of books){
      for(const t of d.tags.length?d.tags:[null]){
        if(!groups.has(t))groups.set(t,[]);
        groups.get(t).push(d);
      }
    }
    for(const t of [...tagsOfAll(),null])if(groups.has(t))group(root,t,groups.get(t));
  }
  async function refresh(){
    const token=++epoch;
    const docs=await Store.list();
    if(token!==epoch)return;
    layout=localStorage.getItem(layoutKey)==='grid'?'grid':'list';
    books=docs.map(({id,title,type,size,addedAt,lastOpened,tags=[]})=>({id,title,type,size,addedAt,lastOpened,tags}));
    render();
  }
  return {init,refresh};
})();
