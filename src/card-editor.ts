import type {CardText,MemberText} from './diagram-editor';

export function editCard(dialog:HTMLDialogElement,initial:CardText,save:(draft:CardText)=>boolean){
  dialog.innerHTML=`<form class="card-form"><header><h2 id="edit-title">编辑类框</h2><button type="button" data-close aria-label="关闭编辑器">×</button></header>
    <label>类名<input required name="name" autocomplete="off"></label>
    <p>拖动成员左侧的手柄调整顺序，或聚焦手柄后按 ↑ ↓。</p>
    <section data-members="attributes"><h3>属性</h3><div class="member-rows"></div><button type="button" data-add>添加属性</button></section>
    <section data-members="methods"><h3>方法</h3><div class="member-rows"></div><button type="button" data-add>添加方法</button></section>
    <p data-error role="alert" hidden></p><footer><button type="button" data-close>取消</button><button class="primary">保存内容</button></footer></form>`;
  const form=dialog.querySelector('form')!;
  const name=form.elements.namedItem('name') as HTMLInputElement;
  name.value=initial.name;
  dialog.querySelectorAll<HTMLButtonElement>('[data-close]').forEach(button=>button.onclick=()=>dialog.close());
  const sections=['attributes','methods'] as const;
  for(const key of sections){
    const section=dialog.querySelector<HTMLElement>(`[data-members="${key}"]`)!;
    const list=section.querySelector<HTMLElement>('.member-rows')!;
    let dragged:HTMLElement|null=null;
    function add(member:MemberText){
      const row=document.createElement('div');row.className='member-row';
      if(member.source!==null)row.dataset.source=String(member.source);
      const label=key==='methods'?'方法签名':'属性名称与类型';
      row.innerHTML=`<button type="button" class="handle" aria-label="调整顺序" draggable="true">⠿</button><input required aria-label="${label}"><button type="button" aria-label="删除成员">×</button>`;
      const input=row.querySelector('input')!;
      input.value=member.text;input.placeholder=key==='methods'?'read(key)':'name: str';
      row.lastElementChild!.addEventListener('click',()=>row.remove());
      const handle=row.querySelector<HTMLButtonElement>('.handle')!;
      handle.ondragstart=e=>{dragged=row;e.dataTransfer!.setData('text/plain',key);e.dataTransfer!.effectAllowed='move';row.classList.add('moving');};
      handle.ondragend=()=>{dragged=null;row.classList.remove('moving');};
      row.ondragover=e=>{if(dragged)e.preventDefault();};
      row.ondrop=e=>{
        if(!dragged||dragged===row)return;
        e.preventDefault();
        const downward=Boolean(dragged.compareDocumentPosition(row)&Node.DOCUMENT_POSITION_FOLLOWING);
        list.insertBefore(dragged,downward?row.nextSibling:row);
      };
      handle.onkeydown=e=>{
        if(e.key==='ArrowUp'&&row.previousElementSibling){e.preventDefault();list.insertBefore(row,row.previousElementSibling);handle.focus();}
        if(e.key==='ArrowDown'&&row.nextElementSibling){e.preventDefault();list.insertBefore(row.nextElementSibling,row);handle.focus();}
      };
      list.append(row);
      return input;
    }
    initial[key].forEach(add);
    section.querySelector<HTMLButtonElement>('[data-add]')!.onclick=()=>add({source:null,text:''}).focus();
  }
  form.onsubmit=e=>{
    e.preventDefault();
    for(const input of form.querySelectorAll('input')){
      if(!input.value.trim()){input.setCustomValidity('请输入内容');input.reportValidity();input.oninput=()=>input.setCustomValidity('');return;}
    }
    const members=(key:string)=>Array.from(form.querySelectorAll<HTMLElement>(`[data-members="${key}"] .member-row`),row=>({
      source:row.dataset.source===undefined?null:Number(row.dataset.source),text:row.querySelector('input')!.value.trim()
    }));
    if(save({name:name.value.trim(),attributes:members('attributes'),methods:members('methods')}))dialog.close();
    else {const message=form.querySelector<HTMLElement>('[data-error]')!;message.hidden=false;message.textContent='无法保存。请检查浏览器本地存储后重试。';}
  };
  dialog.showModal();name.focus();
}
