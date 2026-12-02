import type {AnalysisMode, ArchitectureCurrent, ArchitecturePlan, ArchitectureRun, Graph} from './types';

const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const toolNames: Record<string,string> = {read_file:'阅读源码',read_symbols:'查看类与函数',get_module_details:'查看模块',search_project:'搜索项目',submit_architecture:'提交分层方案'};

async function request<T>(url: string, data?: unknown): Promise<T> {
  const response = await fetch(url,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '请求失败，请重试。');
  return result;
}

export class ArchitecturePanel {
  private host: HTMLElement;
  private onApply: (plan: ArchitecturePlan | null)=>Promise<boolean>;
  private viewApplied = false;
  private onLayer: (layer: number)=>void;
  private repo = '';
  private graph?: Graph;
  private current?: ArchitectureCurrent;
  private run?: ArchitectureRun;
  private ticket = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private error = '';
  private busy = false;
  private pollFailures = 0;
  private modal: HTMLDialogElement;
  private source: HTMLDialogElement;

  constructor(host: HTMLElement, onApply: (plan: ArchitecturePlan | null)=>Promise<boolean>, onLayer: (layer: number)=>void) {
    this.host=host;this.onApply=onApply;this.onLayer=onLayer;
    this.modal=document.createElement('dialog');this.modal.id='architecture-preview';
    this.source=document.createElement('dialog');this.source.id='architecture-source';
    document.body.append(this.modal,this.source);
    this.host.addEventListener('click',event=>{
      const button=(event.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!button || button.disabled) return;
      if (button.id==='analyze-architecture') void this.analyze('replace');
      if (button.id==='supplement-architecture') void this.analyze('supplement');
      if (button.id==='preview-architecture') this.preview();
      if (button.id==='reconnect-architecture' && this.run) {this.pollFailures=0;void this.poll(this.ticket,this.run.id);}
      if (button.dataset.layer!==undefined) {
        const layer=Number(button.dataset.layer), plan=this.current?.applied;
        const modules=new Set(plan?.payload.assignments.filter(a=>plan.payload.layers.find(l=>l.id===a.layer_id)?.order===layer).map(a=>a.module_id));
        if(this.graph?.nodes.some(n=>modules.has(n.module)))this.onLayer(layer);
        else this.preview(plan??undefined,layer);
      }
      if (button.id==='view-applied') this.preview(this.current?.applied ?? undefined);
      if (button.id==='render-applied') void this.displaySaved();
    });
    this.modal.addEventListener('click',event=>{
      const button=(event.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!button || button.disabled) return;
      if (button.dataset.action==='close') this.modal.close();
      if (button.dataset.action==='apply' || button.dataset.action==='discard') void this.decide(button.dataset.action);
      if (button.dataset.path) void this.readEvidence(button.dataset.path,Number(button.dataset.line),
        button.dataset.plan,button.dataset.sha);
    });
    this.render();
  }

  async setProject(repo: string, graph: Graph) {
    this.ticket++;this.pollFailures=0;clearTimeout(this.timer);this.modal.close();this.source.close();
    this.repo=repo;this.graph=graph;this.current=undefined;this.run=undefined;this.error='';this.busy=true;this.viewApplied=false;
    this.render();
    const ticket=this.ticket;
    try {
      const current=await request<ArchitectureCurrent>(this.currentURL());
      if(ticket!==this.ticket)return;
      this.current=current;this.run=current.run??undefined;
      if(current.applied){const displayed=await this.onApply(current.applied);if(ticket===this.ticket)this.viewApplied=displayed;}
      if(ticket!==this.ticket)return;
      if(this.run?.status==='running')this.schedule(ticket,this.run.id);
    } catch(error){if(ticket===this.ticket)this.error=String((error as Error).message);}
    finally{if(ticket===this.ticket){this.busy=false;this.render();}}
  }

  setGraph(graph: Graph) {
    this.graph = graph;
    if (this.current?.applied?.baselineId) {
      this.viewApplied = this.current.applied.baselineId === graph.baselineId;
    }
    if (this.current?.baselineId && this.current.baselineId !== graph.baselineId) {
      void this.refreshBaseline(graph);
    }
    this.render();
  }

  private async refreshBaseline(graph: Graph) {
    const ticket = this.ticket;
    try {
      const current = await request<ArchitectureCurrent>(this.currentURL());
      if (ticket !== this.ticket || graph.baselineId !== this.graph?.baselineId ||
          current.baselineId !== graph.baselineId) return;
      this.current = current;
      this.run = current.run ?? undefined;
      this.viewApplied = !!current.applied;
      this.modal.close();
      this.source.close();
      this.error = '';
      if (this.run?.status === 'running') this.schedule(ticket, this.run.id);
      this.render();
    } catch (error) {
      if (ticket === this.ticket && graph.baselineId === this.graph?.baselineId) {
        this.error = (error as Error).message;
        this.render();
      }
    }
  }

  private currentURL() {
    return `/api/architecture/current?repo=${encodeURIComponent(this.repo)}&sha=${this.graph?.commit}&history=1`;
  }

  private render() {
    const running=this.run?.status==='running';
    const model=this.current?.model;
    const applied=this.current?.applied;
    const draft=this.current?.draft;
    const progress=this.run?.progress;
    const pending=this.graph?.pendingModules?.length || 0;
    const stage=this.error || (running ? progress?.stage || '正在分析项目' : draft ? '方案已生成，等待你确认' : applied ? (this.viewApplied?'已应用保存的架构方案':'方案已保存，类图尚未切换；可重试显示。') : '先看类图，再理解架构');
    const failed=['failed','incomplete','interrupted'].includes(this.run?.status||'');
    const layers=(this.viewApplied?applied?.payload.layers.slice().sort((a,b)=>b.order-a.order):[])||[];
    this.host.innerHTML=`<div class="panel-title"><h2>项目架构</h2><span class="architecture-badge">${applied?(this.viewApplied?'已应用':'已保存'):'当前项目'}</span></div>
      <p class="help">从项目职责理解每一层。确认方案后，类图会按架构高度展开。</p>
      <div class="architecture-actions"><button id="analyze-architecture" class="primary" ${this.busy||running||!model?.configured?'disabled':''}>${running?'正在分析…':applied?'重新分析架构':'分析架构'}</button>
      ${pending?`<button id="supplement-architecture" ${this.busy||running||!model?.configured?'disabled':''}>补充分层 · ${pending} 模块</button>`:''}
      ${draft?'<button id="preview-architecture">预览方案</button>':''}</div>
      ${applied&&!this.viewApplied?`<button id="render-applied" ${this.busy?'disabled':''}>重试显示已保存方案</button>`:''}
      ${this.pollFailures>=3?'<button id="reconnect-architecture">重新连接状态</button>':''}
      <div class="architecture-progress" role="status"><strong>${esc(stage)}</strong>
      ${running?'<div class="analysis-line"><span></span></div>':''}
      ${!this.busy&&model&&!model.configured?'<p>在项目 .env 设置 DEEPSEEK_API_KEY，重启服务后即可分析。</p>':''}
      ${progress?.requests!==undefined?`<p>模型请求 ${progress.requests} / ${model?.maxRequests??30} · 工具 ${progress.tool_calls??0} / ${model?.maxToolCalls??20}</p>`:''}
      ${running&&progress?.events?.length?`<p>${progress.events.slice(-2).map(e=>esc(toolNames[e.tool]||e.tool)).join(' · ')}</p>`:''}
      ${failed?`<p class="architecture-error">${esc(progress?.error||progress?.stage||'分析未完成，请重试。')}</p><p>未形成可应用的完整方案。</p>`:''}
      </div>
      <div class="architecture-layers">${layers.length?layers.map(layer=>`<button class="architecture-layer" data-layer="${layer.order}"><span class="layer-index">L${layer.order}</span><span><strong>${esc(layer.name)}</strong><small>${esc(layer.responsibility)}</small><em>${applied!.payload.assignments.filter(a=>a.layer_id===layer.id).length} 个模块</em></span></button>`).join(''):
      '<div class="architecture-empty"><span>◇</span><h3>结构已经就位</h3><p>当前按模块依赖显示。架构分析会为模块赋予层名称、职责与源码依据。</p><div>本地摘要 → 按需阅读 → 预览确认</div></div>'}</div>
      <div class="architecture-foot">${applied?'<button id="view-applied" class="quiet">查看已应用方案与依据</button>':''}<span>${esc(model?.model||'deepseek-flash')} · ${this.graph?.commit.slice(0,7)||'等待打开'}</span>
      ${progress?.usage?.prompt_tokens!==undefined?`<span>输入 ${progress.usage.prompt_tokens.toLocaleString()} · 输出 ${(progress.usage.completion_tokens??0).toLocaleString()} tokens</span>`:''}</div>`;
  }

  private async displaySaved(){
    const plan=this.current?.applied;if(!plan)return;
    const ticket=this.ticket;this.busy=true;this.error='';this.render();
    try{const displayed=await this.onApply(plan);if(ticket===this.ticket)this.viewApplied=displayed;}
    finally{if(ticket===this.ticket){this.busy=false;this.render();}}
  }

  private async analyze(mode: AnalysisMode) {
    const ticket=this.ticket,repo=this.repo;
    this.busy=true;this.pollFailures=0;this.error='';this.render();
    try{
      const run=await request<ArchitectureRun>('/api/architecture/analyze',{repo,mode,sha:this.graph?.commit});
      if(ticket!==this.ticket)return;
      this.run=run;this.schedule(ticket,run.id);
    }catch(error){if(ticket===this.ticket)this.error=(error as Error).message;}
    finally{if(ticket===this.ticket){this.busy=false;this.render();}}
  }

  private schedule(ticket:number,id:string) {
    clearTimeout(this.timer);
    this.timer=setTimeout(()=>void this.poll(ticket,id),800);
  }

  private async poll(ticket:number,id:string) {
    if(ticket!==this.ticket)return;
    try{
      const run=await request<ArchitectureRun>(`/api/architecture/jobs/${id}?repo=${encodeURIComponent(this.repo)}&history=1`);
      if(ticket!==this.ticket)return;
      this.run=run;
      if(run.status==='running')this.schedule(ticket,id);
      else if(run.status==='ready'){
        const current=await request<ArchitectureCurrent>(this.currentURL());
        if(ticket!==this.ticket)return;
        this.current=current;
        if(current.draft)this.preview();
      }
      this.pollFailures=0;this.error='';
      this.render();
    }catch(error){if(ticket===this.ticket){
      this.pollFailures++;this.error=this.pollFailures<3?'状态连接中断，正在重试…':'状态连接中断，请重新连接查询任务。';
      if(this.pollFailures<3)this.schedule(ticket,id);
      this.render();
    }}
  }

  private preview(plan=this.current?.draft??undefined, layerOrder?:number) {
    if(!plan)return;
    const pending=plan.status==='draft';
    const oldLayers = this.graph?.architectureLayers ?? [];
    const oldOrder = new Map(oldLayers.map(layer => [layer.id, layer.order]));
    const oldPayload = this.current?.applied?.payload;
    const previousNames = new Map(oldPayload?.layers.map(layer => [layer.id, layer.name]));
    const previousModules = new Map(oldPayload?.assignments.map(a => [a.module_id, previousNames.get(a.layer_id)]));
    const name = plan.mode === 'supplement' ? '确认补充分层' : '确认项目的架构分层';
    const impact = plan.mode === 'supplement' ? '应用后保留已有归属，并补齐本批模块。'
      : '应用后，整个仓库的历史视图都会使用新基准。';
    this.modal.innerHTML=`<div class="preview-heading"><div><span class="eyebrow">架构分析 · ${esc(this.current?.model.model)}</span><h2>${pending?name:'已应用的架构方案'}</h2><p>${plan.payload.layers.length} 层 · ${plan.payload.assignments.length} 个模块 · ${esc((plan.anchor ?? this.graph?.commit)?.slice(0,10))}</p></div><button data-action="close" aria-label="关闭架构预览">关闭</button></div>
      <p class="preview-note">${pending?impact:'此方案已保存在本地，历史提交共享同一套归属。'}</p>
      <div class="preview-content">${[...plan.payload.layers].filter(l=>layerOrder===undefined||l.order===layerOrder).sort((a,b)=>b.order-a.order).map(layer=>`<section class="preview-layer"><div class="preview-layer-title"><span>L${layer.order}</span><div><h3>${esc(layer.name)}</h3><p>${esc(layer.responsibility)}</p></div></div>
      ${plan.mode === 'supplement' && pending ? `<p class="muted">${!oldOrder.has(layer.id) ? '新增架构层' : oldOrder.get(layer.id) !== layer.order ? `原显示层号 L${oldOrder.get(layer.id)}` : '已有架构层'}</p>` : ''}
      ${plan.payload.assignments.filter(a=>a.layer_id===layer.id).map(a=>`<article class="preview-module"><code>${esc(a.module_id)||'(根模块)'}</code>${plan.mode === 'replace' && pending && previousModules.get(a.module_id) && previousModules.get(a.module_id) !== layer.name ? `<small>原归属 ${esc(previousModules.get(a.module_id))}</small>` : ''}<p>${esc(a.reason)}</p><div class="source-evidence">${a.evidence.map(e=>`<button data-plan="${esc(plan.id)}" data-sha="${esc(e.sha)}" data-path="${esc(e.path)}" data-line="${e.start_line}">${esc(e.path)}:${e.start_line}–${e.end_line}${e.sha ? ` · ${esc(e.sha.slice(0,8))}` : ''}</button>`).join('')}</div></article>`).join('')}</section>`).join('')}</div>
      <div class="preview-footer"><span>层级为模型判断，可结合源码依据审阅。</span>${pending?'<button data-action="discard">放弃方案</button><button class="primary" data-action="apply">应用方案</button>':''}</div><p id="preview-error" role="alert" hidden></p>`;
    if(!this.modal.open)this.modal.showModal();
  }

  private async decide(action:'apply'|'discard') {
    const plan=this.current?.draft;if(!plan)return;
    const ticket=this.ticket,repo=this.repo;
    this.modal.querySelectorAll<HTMLButtonElement>('button').forEach(b=>b.disabled=true);
    try{
      const result=await request<ArchitecturePlan>(`/api/architecture/plans/${plan.id}/${action}`,{repo,history:true});
      if(ticket!==this.ticket)return;
      if(action==='apply'){
        this.current!.applied=result;
        if (result.baselineId) this.current!.baselineId=result.baselineId;
        const displayed=await this.onApply(result);if(ticket===this.ticket)this.viewApplied=displayed;
      }
      if(ticket!==this.ticket)return;
      this.current!.draft=null;this.modal.close();this.render();
    }catch(error){
      if(ticket===this.ticket){const el=this.modal.querySelector<HTMLElement>('#preview-error')!;el.textContent=(error as Error).message;el.hidden=false;}
    }finally{if(ticket===this.ticket)this.modal.querySelectorAll<HTMLButtonElement>('button').forEach(b=>b.disabled=false);}
  }

  private async readEvidence(path:string,line:number,plan?:string,sha?:string) {
    const ticket=this.ticket;
    try{
      const version = sha && plan ? `&history=1&plan=${encodeURIComponent(plan)}&sha=${encodeURIComponent(sha)}` : '';
      const result=await request<{path:string;start_line:number;content:string}>(`/api/architecture/source?repo=${encodeURIComponent(this.repo)}&path=${encodeURIComponent(path)}&line=${line}${version}`);
      if(ticket!==this.ticket)return;
      this.source.innerHTML=`<div class="panel-title"><h2>${esc(result.path)} ${sha ? `· ${esc(sha.slice(0,8))}` : ''}</h2><button>关闭</button></div><pre>${result.content.split('\n').map((text,index)=>`${String(result.start_line+index).padStart(4)}  ${esc(text)}`).join('\n')}</pre>`;
      this.source.querySelector('button')!.onclick=()=>this.source.close();
      if(!this.source.open)this.source.showModal();
    }catch(error){if(ticket===this.ticket){const el=this.modal.querySelector<HTMLElement>('#preview-error')!;el.textContent=(error as Error).message;el.hidden=false;}}
  }
}
