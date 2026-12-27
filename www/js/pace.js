// 仅统计前台阅读时间。手动阅读长期无操作时停止累计。
const Pace = (() => {
  let id=null,last=0,activeUntil=0,frame=0,tick=0,carry=0;
  const key=id=>'dr.read.'+id;
  function total(id){return Math.max(0,Number(localStorage.getItem(key(id)))||0);}
  function label(ms){
    const seconds=Math.floor(ms/1000);
    if(seconds<60)return seconds+' 秒';
    if(seconds<3600)return Math.floor(seconds/60)+' 分钟';
    return Math.floor(seconds/3600)+' 小时 '+Math.floor(seconds%3600/60)+' 分';
  }
  function flush(){
    const now=performance.now();
    if(id && last && (frame||last<activeUntil)){
      const elapsed=Math.min(15000,Math.max(0,(frame?now:Math.min(now,activeUntil))-last));
      try{localStorage.setItem(key(id),String(Math.floor(total(id)+elapsed)));}catch{}
    }
    last=id&&!document.hidden?now:0;
  }
  function activity(){
    if(!id || document.hidden)return;
    const now=performance.now();
    if(!last||now>activeUntil)last=now;
    activeUntil=now+180000;
  }
  function stop(){
    if(frame)flush();
    cancelAnimationFrame(frame);
    frame=0;
    document.getElementById('stop-pace').hidden=true;
  }
  function end(){
    stop();flush();id=null;last=0;
  }
  function begin(doc){
    end();id=doc.id;activity();
  }
  function start(){
    if(!id||document.hidden)return;
    stop();activity();carry=0;tick=performance.now();
    document.getElementById('stop-pace').hidden=false;
    function step(now){
      if(!id||document.hidden||scrollY+innerHeight>=document.documentElement.scrollHeight-1){
        stop();return;
      }
      carry+=Math.max(0,Math.min(now-tick,80))*Settings.get().speed/1000;
      tick=now;
      if(carry>=1){
        const dy=Math.floor(carry);
        scrollBy(0,dy);carry-=dy;
      }
      frame=requestAnimationFrame(step);
    }
    frame=requestAnimationFrame(step);
  }
  function init(){
    document.getElementById('stop-pace').onclick=stop;
    for(const event of ['pointerdown','touchstart','keydown','wheel','readerNext','readerPrevious']){
      window.addEventListener(event,()=>{stop();activity();},{capture:true,passive:true});
    }
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden){stop();flush();last=0;}else activity();
    });
    window.addEventListener('pagehide',()=>{stop();flush();last=0;});
    setInterval(flush,10000);
  }
  return {init,begin,end,start,stop,total,label,key,flush};
})();
