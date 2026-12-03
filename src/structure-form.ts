import {qualifiedName} from './structure-draft';
import type {StructureEdit,Link} from './structure-draft';
import type {Graph,ClassNode} from './types';

export function structureForm(dialog:HTMLDialogElement,view:Graph,parsed:Graph,from:ClassNode|undefined,
  addingClass:boolean,save:(edit:StructureEdit)=>Promise<void>){
  const java=view.language==='java';
  const unit=java?'包':'模块';
  dialog.innerHTML=`<form class="card-form"><header><h2 id="structure-title">${addingClass?'添加类':'添加关系'}</h2></header>
    ${addingClass?`<label>类名<input name="name" required autocomplete="off"></label><label>${unit}<select name="module"></select></label>
      ${java?'<label>声明类型<select name="declaration"><option value="class">类</option><option value="interface">接口</option></select></label>':''}`:
      `<p data-source></p><label>关系类型<select name="kind"><option value="references">依赖引用</option><option value="inherits">继承</option>${java?'<option value="implements">接口实现</option>':''}</select></label>
      <label>查找目标<input type="search" name="filter" placeholder="按类名或模块筛选"></label><label>目标类<select name="target" required></select></label>`}
    <p role="alert" hidden></p><footer><button type="button">取消</button><button class="primary">添加</button></footer></form>`;
  const form=dialog.querySelector('form')!, submit=form.querySelector<HTMLButtonElement>('button.primary')!;
  const select=(name:string)=>form.elements.namedItem(name) as HTMLSelectElement;
  form.querySelector<HTMLButtonElement>('button[type=button]')!.onclick=()=>dialog.close();
  if(addingClass){
    const modules=[...new Set(parsed.nodes.map(n=>n.module))].sort();
    if(!modules.length)modules.push('');
    for(const m of modules)select('module').add(new Option(m||'根'+unit,m));
    if(from)select('module').value=from.module;
  }else{
    form.querySelector('[data-source]')!.textContent='起点：'+qualifiedName(from!);
    const filter=form.elements.namedItem('filter') as HTMLInputElement;
    const targets=view.nodes.filter(n=>n.id!==from!.id).map(n=>({n,label:qualifiedName(n)})).sort((a,b)=>a.label.localeCompare(b.label));
    const refresh=()=>{
      const target=select('target'),old=target.value,query=filter.value.toLowerCase().trim();
      target.replaceChildren(...targets.filter(({n,label})=>label.toLowerCase().includes(query)&&(select('kind').value!=='implements'||n.declaration==='interface')).map(({n,label})=>new Option(label,n.id)));
      if([...target.options].some(o=>o.value===old))target.value=old;
      submit.disabled=!target.length;
    };
    filter.oninput=refresh;select('kind').onchange=refresh;refresh();
  }
  form.onsubmit=async event=>{
    event.preventDefault();
    if(submit.disabled)return;
    const data=new FormData(form);
    const edit:StructureEdit=addingClass?{type:'add',node:{id:'draft:'+crypto.randomUUID(),name:String(data.get('name')).trim(),module:select('module').value,
      declaration:data.get('declaration')==='interface'?'interface':'class'}}:{type:'link',edge:{source:from!.id,target:select('target').value,kind:select('kind').value as Link['kind']}};
    submit.disabled=true;
    try{await save(edit);dialog.close();}
    catch(e){const message=form.querySelector<HTMLElement>('[role=alert]')!;message.textContent=(e as Error).message;message.hidden=false;}
    finally{submit.disabled=false;}
  };
  dialog.showModal();
}
