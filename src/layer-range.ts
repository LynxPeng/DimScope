export type LayerSelection = readonly [number,number] | null;
export type LayerOption = {layer:number;label:string;count:number};

/** Discrete two-handle range: positions index real planes, not missing layer IDs. */
export class LayerRange {
  private items:LayerOption[]=[];
  private lower=0;
  private upper=0;
  private track:HTMLElement;
  private handles:HTMLButtonElement[];
  private ticks:HTMLElement;
  private output:HTMLElement;
  private drag:{side:number;pointer:number}|undefined;
  private host:HTMLElement;
  private onChange:(range:LayerSelection,commit:boolean)=>void;

  constructor(host:HTMLElement,onChange:(range:LayerSelection,commit:boolean)=>void){
    this.host=host;this.onChange=onChange;
    host.classList.add('layer-range');
    host.innerHTML=`<div class="range-caption"><span>显示层级</span><output></output></div>
      <div class="range-track"><div class="range-shape" aria-hidden="true"></div>
      <button type="button" class="range-handle range-start" role="slider" aria-label="起始层" aria-orientation="horizontal"></button>
      <button type="button" class="range-handle range-end" role="slider" aria-label="终止层" aria-orientation="horizontal"></button></div>
      <div class="range-ticks" aria-label="单层快捷选择"></div>`;
    this.track=host.querySelector('.range-track')!;this.ticks=host.querySelector('.range-ticks')!;
    this.output=host.querySelector('output')!;this.handles=[...host.querySelectorAll<HTMLButtonElement>('.range-handle')];
    this.track.addEventListener('pointerdown',event=>{
      if(event.button!==0||this.items.length<2)return;
      const handle=(event.target as HTMLElement).closest('.range-handle');
      const index=this.indexAt(event.clientX);
      const side=handle?this.handles.indexOf(handle as HTMLButtonElement):Math.abs(index-this.lower)<Math.abs(index-this.upper)?0:1;
      this.drag={side,pointer:event.pointerId};this.track.setPointerCapture(event.pointerId);
      this.handles[side].focus({preventScroll:true});event.preventDefault();
      if(!handle)this.move(side,index,false);
    });
    this.track.addEventListener('pointermove',event=>{if(this.drag?.pointer===event.pointerId)this.move(this.drag.side,this.indexAt(event.clientX),false);});
    const finish=(event:PointerEvent)=>{
      if(this.drag?.pointer!==event.pointerId)return;
      this.drag=undefined;this.onChange(this.value,true);
    };
    this.track.addEventListener('pointerup',finish);this.track.addEventListener('pointercancel',finish);
    this.track.addEventListener('lostpointercapture',finish);
    this.handles.forEach((handle,side)=>handle.addEventListener('keydown',event=>{
      const current=side===0?this.lower:this.upper;
      const values:Record<string,number>={ArrowLeft:current-1,ArrowDown:current-1,ArrowRight:current+1,ArrowUp:current+1,
        Home:0,End:this.items.length-1,PageDown:current-3,PageUp:current+3};
      if(event.key in values){event.preventDefault();this.move(side,values[event.key],true);}
    }));
    this.setLayers([]);
  }
  get value():LayerSelection{
    return !this.items.length||(this.lower===0&&this.upper===this.items.length-1)?null:[this.items[this.lower].layer,this.items[this.upper].layer];
  }
  setLayers(items:LayerOption[]){
    this.drag=undefined;this.items=[...items].sort((a,b)=>a.layer-b.layer);this.lower=0;this.upper=Math.max(0,items.length-1);
    this.ticks.replaceChildren();
    const step=Math.max(1,Math.ceil((items.length-1)/10));
    this.items.forEach((item,i)=>{
      if(i%step&&i!==items.length-1)return;
      const button=document.createElement('button');button.type='button';button.textContent=`L${item.layer}`;
      button.dataset.layer=String(item.layer);button.dataset.count=String(item.count);
      button.setAttribute('aria-label',`只显示 ${item.label}`);button.title=`${item.label} · ${item.count} 个类`;
      button.style.left=`${this.percent(i)}%`;
      button.onclick=()=>{this.lower=i;this.upper=i;this.render();this.onChange(this.value,true);};this.ticks.append(button);
    });this.render();
  }
  setValue(range:LayerSelection){
    if(!range){this.lower=0;this.upper=Math.max(0,this.items.length-1);}
    else{
      const lower=this.items.findIndex(item=>item.layer>=range[0]);
      let upper=this.items.length-1;
      while(upper>=0&&this.items[upper].layer>range[1])upper--;
      if(lower<0||upper<lower)return;
      this.lower=lower;this.upper=upper;
    }this.render();
  }
  private percent(index:number){return this.items.length>1?100*index/(this.items.length-1):50;}
  private indexAt(x:number){const box=this.track.getBoundingClientRect();return Math.round(Math.max(0,Math.min(1,(x-box.left)/Math.max(1,box.width)))*(this.items.length-1));}
  private move(side:number,index:number,commit:boolean){
    if(side===0)this.lower=Math.max(0,Math.min(this.upper,index));
    else this.upper=Math.max(this.lower,Math.min(this.items.length-1,index));
    this.render();this.onChange(this.value,commit);
  }
  private render(){
    const a=this.items[this.lower],b=this.items[this.upper];
    this.host.dataset.collapsed=String(this.lower===this.upper);
    this.host.dataset.empty=String(!a);
    this.host.style.setProperty('--range-start',`${this.percent(this.lower)}%`);
    this.host.style.setProperty('--range-end',`${this.percent(this.upper)}%`);
    this.output.textContent=a?(this.lower===this.upper?`L${a.layer}`:`L${a.layer} — L${b.layer}`):'暂无类图层';
    this.handles.forEach((handle,side)=>{
      const item=side===0?a:b;
      handle.disabled=this.items.length<2;
      handle.style.left=`${this.percent(side===0?this.lower:this.upper)}%`;
      handle.setAttribute('aria-valuemin',String((side===0?this.items[0]:a)?.layer??0));
      handle.setAttribute('aria-valuemax',String((side===0?b:this.items.at(-1))?.layer??0));
      handle.setAttribute('aria-valuenow',String(item?.layer??0));
      handle.setAttribute('aria-valuetext',item?`${item.label}，${item.count} 个类`:'没有可显示的层');
      handle.title=item?`${side===0?'起始':'终止'}：${item.label}`:'没有可显示的层';
    });
    this.ticks.querySelectorAll<HTMLButtonElement>('button').forEach(button=>{
      const layer=Number(button.dataset.layer);button.classList.toggle('in-range',!!a&&layer>=a.layer&&layer<=b.layer);
      button.setAttribute('aria-pressed',String(this.lower===this.upper&&a?.layer===layer));
    });
  }
}
