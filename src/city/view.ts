import { CityScene } from './scene';
import type { CityData, CityParams, ColorMode, HeightMetric } from './scene';
import './city.css';

const METRIC_NAMES: Record<HeightMetric, string> = { m: '方法数', a: '属性数', loc: '代码行数', touches: '累计变更' };
const KIND_NAMES: Record<string, string> = { class: '类', interface: '接口', enum: '枚举', record: '记录', annotation: '注解' };
const KIND_COLORS: Record<string, string> = { class: '#2dd4bf', interface: '#60a5fa', enum: '#fbbf24', record: '#a3e635', annotation: '#fb4d6d' };
const escapeHTML = (value: unknown) => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const fmtDate = (iso: string) => (iso || '').slice(0, 10);

export interface CityViewCallbacks {
  onCommit?: (sha: string) => void;
  onSample?: (sample: number) => void;
}

export class CityView {
  readonly scene: CityScene;
  private root: HTMLElement;
  private cb: CityViewCallbacks;
  private data: CityData | null = null;
  private idx = 0;
  private playing = false;
  private loop = true;
  private speed = 1500;
  private refIdx: number | null = null;
  private selected: string | null = null;
  private dragging = false;
  private wasPlaying = false;
  private timer: number | undefined;
  private active = false;
  private downX = 0;
  private downY = 0;
  private toastTimer: number | undefined;
  private keyHandler = (e: KeyboardEvent) => this.onKey(e);

  constructor(container: HTMLElement, cb: CityViewCallbacks = {}) {
    this.root = container;
    this.cb = cb;
    container.classList.add('city-root');
    container.innerHTML = `
      <canvas id="cv-scene"></canvas>
      <div id="cv-vignette" aria-hidden="true"></div>
      <header id="cv-top">
        <div class="cv-brand">
          <svg viewBox="0 0 32 32" aria-hidden="true"><rect x="3" y="14" width="6" height="15" rx="1" fill="#2dd4bf"/><rect x="11" y="7" width="6" height="22" rx="1" fill="#fbbf24"/><rect x="19" y="11" width="6" height="18" rx="1" fill="#60a5fa"/><rect x="27" y="17" width="3" height="12" rx="1" fill="#fb4d6d"/><circle cx="14" cy="3.5" r="2" fill="#fb4d6d"/></svg>
          <div><h1>EvoCity<span>·</span><b>演化之城</b></h1><p id="cv-meta">—</p></div>
        </div>
        <div class="cv-hud">
          <div><span id="cv-alive">0</span><label>存活建筑</label></div>
          <div><span id="cv-districts">0</span><label>街区</label></div>
          <div><span id="cv-frame">0/0</span><label>时间帧</label></div>
        </div>
        <div class="cv-top-actions">
          <button id="cv-export" title="导出当前帧 PNG"><svg viewBox="0 0 24 24"><path d="M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2"/></svg><span>导出帧</span></button>
          <button id="cv-reset" title="重置相机视角"><svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 109-9 9.75 9.75 0 00-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg><span>重置视角</span></button>
          <button id="cv-panel-toggle" title="收起/展开控制面板"><svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h10M4 18h16"/><circle cx="18" cy="12" r="2.4"/></svg></button>
        </div>
      </header>
      <aside id="cv-panel" aria-label="城市可视化控制面板">
        <section>
          <h2><i class="cv-tick t-time"></i>时间编码<em>t-dimension</em></h2>
          <div class="cv-field"><label for="cv-color-mode">颜色语义</label><div class="cv-select"><select id="cv-color-mode">
            <option value="recency" selected>修改新近度（热→冷）</option><option value="churn">累计变更频率</option>
            <option value="delta">对比基准 Δ（双时点）</option><option value="kind">类型（类/接口/枚举…）</option>
            <option value="district">街区归属</option></select></div></div>
          <div class="cv-field" id="cv-field-window"><label for="cv-window">新近窗口<output id="cv-out-window">5 帧</output></label><input type="range" id="cv-window" min="1" max="12" step="1" value="5"></div>
          <div class="cv-field"><label for="cv-ghost">幽灵透明度<output id="cv-out-ghost">0.22</output></label><input type="range" id="cv-ghost" min="0" max="0.6" step="0.02" value="0.22"><p class="cv-hint">紫色线框 = 尚未诞生 · 红色残影 = 已拆除</p></div>
          <div class="cv-field"><label>对比基准时点</label><div class="cv-ref-row"><button id="cv-pin" class="cv-mini">钉住当前帧</button><button id="cv-unpin" class="cv-mini ghost" disabled>清除</button></div><p id="cv-ref-info" class="cv-hint">未设置 · 切到「对比基准 Δ」前请先钉住</p></div>
        </section>
        <section>
          <h2><i class="cv-tick t-form"></i>形态映射<em>geometry</em></h2>
          <div class="cv-grid2">
            <div class="cv-field"><label for="cv-height">楼高</label><div class="cv-select"><select id="cv-height"><option value="m" selected>方法数</option><option value="a">属性数</option><option value="loc">代码行数</option><option value="touches">累计变更</option></select></div></div>
            <div class="cv-field"><label for="cv-footprint">底面积</label><div class="cv-select"><select id="cv-footprint"><option value="a" selected>属性数</option><option value="m">方法数</option></select></div></div>
          </div>
          <div class="cv-field"><label for="cv-hscale">高度倍率<output id="cv-out-hscale">1.0×</output></label><input type="range" id="cv-hscale" min="0.2" max="2.2" step="0.05" value="1"></div>
          <div class="cv-field"><label for="cv-spacing">街区间距<output id="cv-out-spacing">1.0×</output></label><input type="range" id="cv-spacing" min="0.6" max="2" step="0.05" value="1"></div>
        </section>
        <section>
          <h2><i class="cv-tick t-scene"></i>场景氛围<em>atmosphere</em></h2>
          <div class="cv-field"><label for="cv-bloom">霓虹辉光<output id="cv-out-bloom">0.55</output></label><input type="range" id="cv-bloom" min="0" max="1.5" step="0.05" value="0.55"></div>
          <div class="cv-field"><label for="cv-fog">夜雾浓度<output id="cv-out-fog">1.0×</output></label><input type="range" id="cv-fog" min="0" max="2.2" step="0.05" value="1"></div>
          <div class="cv-field"><label for="cv-edges">关系连线</label><div class="cv-select"><select id="cv-edges"><option value="none">关闭</option><option value="struct" selected>继承 + 实现</option><option value="all">全部（含引用）</option></select></div></div>
          <div class="cv-toggles">
            <label><input type="checkbox" id="cv-labels" checked><span></span>街区标签</label>
            <label><input type="checkbox" id="cv-orbit" checked><span></span>自动环游</label>
            <label><input type="checkbox" id="cv-particles" checked><span></span>悬浮粒子</label>
          </div>
        </section>
        <section>
          <h2><i class="cv-tick t-data"></i>时间线采样<em>timeline</em></h2>
          <div class="cv-field"><label for="cv-sample">提交帧</label><div class="cv-select"><select id="cv-sample"><option value="0" selected>全量（≤300 提交）</option><option value="20">均匀采样 20 帧</option><option value="40">均匀采样 40 帧</option></select></div><p class="cv-hint">切换后重新读取 Git 对象生成时间线</p></div>
        </section>
        <section class="cv-actions">
          <button id="cv-jump-end">跳到最新 skyline</button>
          <button id="cv-replay" class="cv-primary">从头回放城市生长</button>
        </section>
        <section class="cv-note">
          <h2><i class="cv-tick t-note"></i>映射说明</h2>
          <ul><li><b>建筑</b> = 类 / 接口 / 枚举（AST 抽取）</li><li><b>街区</b> = 包 / 模块，同组建筑共面</li><li><b>楼高</b> = 所选度量，随时间帧生长 / 坍缩</li><li><b>颜色</b> = 时间语义；<b>线框/透明</b> = 未来 / 拆除</li><li><b>光柱</b> = 当前提交的新增 / 修改 / 删除事件</li></ul>
          <p>隐喻源流：Wettel &amp; Lanza CodeCity · Steinbrückner 演化段</p>
        </section>
      </aside>
      <aside id="cv-drawer" aria-label="建筑详情" aria-hidden="true">
        <div class="cv-drawer-head"><div><span id="cv-kind" class="cv-kind">class</span><h2 id="cv-name">—</h2><p id="cv-pkg">—</p></div><button id="cv-drawer-close" title="关闭详情"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
        <div class="cv-drawer-body">
          <p id="cv-file" class="cv-file">—</p>
          <div id="cv-metrics" class="cv-metrics"></div>
          <div class="cv-spark"><div><span id="cv-spark-title">方法数 · 全时间线</span><span id="cv-spark-range"></span></div><svg id="cv-sparkline" viewBox="0 0 280 72" preserveAspectRatio="none"></svg></div>
          <div id="cv-facts" class="cv-facts"></div>
          <h3>演化事件 <span id="cv-event-count"></span></h3>
          <ul id="cv-events" class="cv-events"></ul>
          <button id="cv-focus" class="cv-primary">相机聚焦此建筑</button>
        </div>
      </aside>
      <div id="cv-legend"></div>
      <div id="cv-tooltip" role="tooltip"></div>
      <div id="cv-toast"></div>
      <footer id="cv-timeline">
        <div class="cv-transport">
          <button id="cv-prev" title="上一帧（←）"><svg viewBox="0 0 24 24"><path d="M18 5v14l-9-7zM7 5v14"/></svg></button>
          <button id="cv-play" class="cv-play" title="播放 / 暂停（空格）"><svg id="cv-icon-play" viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z"/></svg><svg id="cv-icon-pause" viewBox="0 0 24 24" hidden><path d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z"/></svg></button>
          <button id="cv-next" title="下一帧（→）"><svg viewBox="0 0 24 24"><path d="M6 5v14l9-7zM17 5v14"/></svg></button>
          <button id="cv-loop" class="cv-loop active" title="循环播放"><svg viewBox="0 0 24 24"><path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 014-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 01-4 4H3"/></svg></button>
          <div class="cv-select cv-speed"><select id="cv-speed" title="播放速度"><option value="2600">0.5×</option><option value="1500" selected>1×</option><option value="850">2×</option><option value="480">4×</option></select></div>
        </div>
        <div class="cv-track-zone">
          <div class="cv-track-head"><span>提交时间线</span><span id="cv-chips" class="cv-chips"></span></div>
          <div id="cv-track" tabindex="0" role="slider" aria-label="时间帧滑杆" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0">
            <div id="cv-ticks"></div><div id="cv-fill"></div><div id="cv-handle"><span id="cv-handle-date"></span></div>
          </div>
          <div class="cv-dates"><span id="cv-date-start">—</span><span id="cv-date-end">—</span></div>
        </div>
        <div class="cv-commit">
          <div><span id="cv-commit-idx">0/0</span><span id="cv-sha" class="cv-sha">—</span></div>
          <p id="cv-subject">—</p><p id="cv-commit-meta">—</p>
        </div>
      </footer>
      <div id="cv-loader"><div><h2>EvoCity</h2><p id="cv-loader-text">正在构筑城市…</p><div class="cv-loader-bar"><i id="cv-loader-fill"></i></div></div></div>`;
    this.scene = new CityScene(this.$<HTMLCanvasElement>('cv-scene'), container);
    (window as unknown as { __city?: CityView }).__city = this;
    this.bind();
    window.addEventListener('keydown', this.keyHandler);
  }

  private $<T extends HTMLElement = HTMLElement>(id: string): T {
    return this.root.querySelector<T>('#' + id)!;
  }

  private toast(msg: string): void {
    const el = this.$('cv-toast');
    el.textContent = msg;
    el.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => el.classList.remove('show'), 2400);
  }

  setActive(on: boolean): void {
    this.active = on;
    this.scene.setRunning(on);
    if (!on) this.setPlaying(false);
  }

  setData(data: CityData): void {
    this.data = data;
    this.idx = 0;
    this.refIdx = null;
    this.selected = null;
    this.closeDrawer();
    this.$<HTMLButtonElement>('cv-unpin').disabled = true;
    this.$('cv-ref-info').textContent = '未设置 · 切到「对比基准 Δ」前请先钉住';
    this.scene.setParams({ refIdx: null });
    this.scene.setData(data);
    this.$('cv-meta').textContent = `${data.meta.repo} · ${data.meta.totalCommits} 提交 · ${data.meta.classCount} 类型 · ${data.meta.commitCount} 帧${data.meta.sampled ? '采样' : '全量'}`;
    this.$('cv-date-start').textContent = fmtDate(data.commits[0].date);
    this.$('cv-date-end').textContent = fmtDate(data.commits[data.commits.length - 1].date);
    this.$('cv-track').setAttribute('aria-valuemax', String(data.timeline.length - 1));
    const zone = this.$('cv-ticks');
    zone.innerHTML = '';
    const maxChurn = Math.max(1, ...data.timeline.map(s => s.churn));
    data.timeline.forEach((snap, i) => {
      const tick = document.createElement('div');
      tick.className = 'cv-tick-bar ' + (snap.removed.length ? 't-removed' : snap.added.length ? 't-added' : snap.modified.length ? 't-modified' : '');
      tick.style.left = (data.timeline.length === 1 ? 50 : (i / (data.timeline.length - 1)) * 100) + '%';
      tick.style.height = (5 + Math.sqrt(snap.churn / maxChurn) * 17) + 'px';
      tick.title = `${fmtDate(data.commits[i].date)} · ${data.commits[i].subject}`;
      zone.appendChild(tick);
    });
    this.applyFrame(0, false);
    this.renderLegend();
    this.setPlaying(!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  setLoading(): void {
    this.setPlaying(false);
    this.$('cv-loader').classList.remove('done');
  }

  finishLoading(sample: number): void {
    this.$<HTMLSelectElement>('cv-sample').value = String(sample);
    this.$('cv-loader').classList.add('done');
  }

  syncCommit(sha: string, date?: string): void {
    if (!this.data) return;
    let idx = this.data.commits.findIndex(c => c.sha === sha);
    if (idx < 0 && date) {
      const target = Date.parse(date);
      let best = Infinity;
      this.data.commits.forEach((c, i) => {
        const d = Math.abs(Date.parse(c.date) - target);
        if (d < best) { best = d; idx = i; }
      });
    }
    if (idx >= 0 && idx !== this.idx) this.applyFrame(idx, false);
  }

  private applyFrame(idx: number, pulse = true): void {
    if (!this.data) return;
    const n = this.data.timeline.length;
    this.idx = Math.min(n - 1, Math.max(0, idx));
    this.scene.setFrame(this.idx, { pulse });
    const snap = this.data.timeline[this.idx];
    const commit = this.data.commits[this.idx];
    this.$('cv-alive').textContent = String(Object.keys(snap.classes).length);
    this.$('cv-districts').textContent = String(new Set(Object.keys(snap.classes).map(id => this.data!.registry[id].pkg)).size);
    this.$('cv-frame').textContent = `${this.idx + 1}/${n}`;
    this.$('cv-commit-idx').textContent = `${this.idx + 1}/${n}`;
    this.$('cv-sha').textContent = commit.sha.slice(0, 8);
    this.$('cv-subject').textContent = commit.subject;
    this.$('cv-commit-meta').textContent = `${fmtDate(commit.date)} · ${commit.author}`;
    const chips: string[] = [];
    if (snap.added.length) chips.push(`<span class="cv-chip added">+${snap.added.length} 新增</span>`);
    if (snap.modified.length) chips.push(`<span class="cv-chip modified">~${snap.modified.length} 修改</span>`);
    if (snap.removed.length) chips.push(`<span class="cv-chip removed">−${snap.removed.length} 拆除</span>`);
    if (snap.churn) chips.push(`<span class="cv-chip churn">±${snap.churn.toLocaleString()} 行</span>`);
    this.$('cv-chips').innerHTML = chips.join('');
    const frac = n === 1 ? 1 : this.idx / (n - 1);
    this.$('cv-fill').style.width = frac * 100 + '%';
    this.$('cv-handle').style.left = frac * 100 + '%';
    this.$('cv-handle-date').textContent = fmtDate(commit.date);
    this.$('cv-track').setAttribute('aria-valuenow', String(this.idx));
    const ticks = this.$('cv-ticks').children;
    for (let i = 0; i < ticks.length; i++) {
      ticks[i].classList.toggle('past', i <= this.idx);
      ticks[i].classList.toggle('future', i > this.idx);
    }
    if (this.selected) this.updateDrawer();
    this.cb.onCommit?.(commit.sha);
  }

  private step(delta: number): void {
    if (!this.data) return;
    const n = this.data.timeline.length;
    let next = this.idx + delta;
    if (next >= n) { if (this.loop) next = 0; else { next = n - 1; this.setPlaying(false); } }
    if (next < 0) next = this.loop ? n - 1 : 0;
    this.applyFrame(next);
  }

  private schedule(): void {
    window.clearTimeout(this.timer);
    if (!this.playing) return;
    this.timer = window.setTimeout(() => { this.step(1); this.schedule(); }, this.speed);
  }

  private setIcon(id: string, show: boolean): void {
    const el = this.root.querySelector<SVGElement>('#' + id)!;
    if (show) el.removeAttribute('hidden'); else el.setAttribute('hidden', '');
  }

  private setPlaying(on: boolean): void {
    this.playing = on;
    this.setIcon('cv-icon-play', !on);
    this.setIcon('cv-icon-pause', on);
    this.schedule();
  }

  private renderLegend(): void {
    const mode = this.scene.params.colorMode;
    const ghost = `<span class="cv-li"><i class="cv-sw wire"></i>尚未诞生</span><span class="cv-li"><i class="cv-sw ruin"></i>已拆除</span>`;
    let html = '';
    if (mode === 'recency') html = `<div class="cv-legend-title">修改新近度 · 窗口 ${this.scene.params.window} 帧</div><div class="cv-legend-row"><span class="cv-grad-wrap"><i class="cv-grad" style="background:linear-gradient(90deg,#ff7a29,#2dd4bf,#46688c)"></i><span class="cv-ends"><span>刚修改</span><span>沉寂</span></span></span>${ghost}</div>`;
    else if (mode === 'churn') html = `<div class="cv-legend-title">累计变更频率（至当前帧）</div><div class="cv-legend-row"><span class="cv-grad-wrap"><i class="cv-grad" style="background:linear-gradient(90deg,#38bdf8,#a3e635,#fbbf24,#fb4d6d)"></i><span class="cv-ends"><span>稳定</span><span>热点</span></span></span>${ghost}</div>`;
    else if (mode === 'kind') html = `<div class="cv-legend-title">类型语义</div><div class="cv-legend-row">` + Object.entries(KIND_NAMES).map(([k, v]) => `<span class="cv-li"><i class="cv-sw" style="background:${KIND_COLORS[k]};color:${KIND_COLORS[k]}"></i>${v}</span>`).join('') + ghost + '</div>';
    else if (mode === 'district') html = `<div class="cv-legend-title">街区归属（包/模块）</div><div class="cv-legend-row">` + [...this.scene.districts.values()].map(d => `<span class="cv-li"><i class="cv-sw" style="background:#${d.color.getHexString()};color:#${d.color.getHexString()}"></i>${escapeHTML(d.short)}</span>`).join('') + ghost + '</div>';
    else {
      const refText = this.refIdx == null ? '未钉住基准 · 全部显示为中性色' : `基准帧 ${this.refIdx + 1}（${fmtDate(this.data!.commits[this.refIdx].date)}）→ 当前帧 ${this.idx + 1}`;
      html = `<div class="cv-legend-title">对比基准 Δ · ${refText}</div><div class="cv-legend-row"><span class="cv-li"><i class="cv-sw" style="background:#a3e635;color:#a3e635"></i>当前有·基准无</span><span class="cv-li"><i class="cv-sw" style="background:#fbbf24;color:#fbbf24"></i>有修改</span><span class="cv-li"><i class="cv-sw" style="background:#5b7089;color:#5b7089"></i>未变化</span>${ghost}</div>`;
    }
    this.$('cv-legend').innerHTML = html;
  }

  private openDrawer(id: string): void {
    this.selected = id;
    this.scene.setSelected(id);
    this.root.classList.add('drawer-open');
    this.$('cv-drawer').setAttribute('aria-hidden', 'false');
    this.updateDrawer();
  }

  private closeDrawer(): void {
    this.selected = null;
    this.scene.setSelected(null);
    this.root.classList.remove('drawer-open');
    this.$('cv-drawer').setAttribute('aria-hidden', 'true');
  }

  private updateDrawer(): void {
    const id = this.selected;
    if (!id || !this.data) return;
    const r = this.data.registry[id];
    const snap = this.data.timeline[this.idx];
    const cur = snap.classes[id];
    const vals = cur || this.data.timeline[r.last].classes[id] || [0, 0, 0];
    const born = r.first <= this.idx;
    this.$('cv-name').textContent = r.name;
    this.$('cv-kind').textContent = `${KIND_NAMES[r.kind] || r.kind} · ${r.kind}`;
    this.$('cv-kind').dataset.kind = r.kind;
    this.$('cv-pkg').textContent = r.pkg || '(default)';
    this.$('cv-file').textContent = r.file;
    const stateLabel = !born ? '尚未诞生' : cur ? '存活' : '已拆除';
    const stateColor = !born ? '#8b5cf6' : cur ? '#2dd4bf' : '#fb4d6d';
    const metrics = [
      { name: '方法', v: vals[0], max: Math.max(1, r.maxM) },
      { name: '属性', v: vals[1], max: Math.max(1, r.maxA) },
      { name: '代码行', v: vals[2], max: Math.max(1, r.maxLoc) },
    ];
    this.$('cv-metrics').innerHTML = metrics.map((m, i) => `<div class="cv-metric ${i === 0 ? 'hot' : ''}"><div class="v">${m.v}</div><div class="n">${m.name}</div><div class="b"><i style="width:${Math.min(100, (m.v / m.max) * 100)}%"></i></div></div>`).join('');
    this.$('cv-facts').innerHTML = `<span>状态 <b style="color:${stateColor}">${stateLabel}</b></span><span>首次出现 <b>${fmtDate(this.data.commits[r.first].date)}</b></span><span>最后存在 <b>${fmtDate(this.data.commits[r.last].date)}</b></span><span>累计变更 <b>${this.scene.cumTouches.get(id)![this.idx]}</b> 次</span>`;
    this.drawSparkline(id);
    const events: { i: number; type: string }[] = [];
    this.data.timeline.forEach((s, i) => {
      const type = s.added.includes(id) ? 'added' : s.modified.includes(id) ? 'modified' : s.removed.includes(id) ? 'removed' : null;
      if (type) events.push({ i, type });
    });
    this.$('cv-event-count').textContent = `（${events.length}）`;
    const labels: Record<string, string> = { added: '诞生', modified: '修改', removed: '拆除' };
    this.$('cv-events').innerHTML = events.map(e => `<li class="ev-${e.type}" data-frame="${e.i}"><span class="d">${fmtDate(this.data!.commits[e.i].date).slice(5)}</span><span class="t"><b>${labels[e.type]}</b> · ${escapeHTML(this.data!.commits[e.i].subject)}</span></li>`).join('');
  }

  private drawSparkline(id: string): void {
    const data = this.data!;
    const r = data.registry[id];
    const metric = this.scene.params.heightMetric;
    const n = data.timeline.length;
    const series = data.timeline.map((s, i) => metric === 'touches' ? this.scene.cumTouches.get(id)![i] : (s.classes[id] ? s.classes[id][{ m: 0, a: 1, loc: 2 }[metric]] : null));
    const maxV = Math.max(1, ...series.filter((v): v is number => v != null));
    const W = 280, H = 72, pad = 4;
    const x = (i: number) => pad + (n === 1 ? W / 2 : (i / (n - 1)) * (W - pad * 2));
    const y = (v: number) => H - pad - (v / maxV) * (H - pad * 2);
    let path = '', area = '', started = false, lastAlive = 0;
    series.forEach((v, i) => {
      if (v == null) { started = false; return; }
      lastAlive = i;
      path += `${started ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)} `;
      area += `${started ? 'L' : 'M'}${x(i).toFixed(1)},${H - pad} L${x(i).toFixed(1)},${y(v).toFixed(1)} `;
      started = true;
    });
    if (area) area += `L${x(lastAlive).toFixed(1)},${H - pad} Z`;
    const futureW = r.first > 0 ? x(r.first) - pad : 0;
    const ruinX = r.last < n - 1 ? x(r.last + 1) : W;
    const cx = x(this.idx);
    this.$('cv-spark-title').textContent = `${METRIC_NAMES[metric]} · 全时间线`;
    this.$('cv-spark-range').textContent = `峰值 ${maxV}`;
    this.$('cv-sparkline').innerHTML = `<defs><linearGradient id="cvsg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2dd4bf" stop-opacity="0.5"/><stop offset="1" stop-color="#2dd4bf" stop-opacity="0.02"/></linearGradient></defs>`
      + (futureW > 0 ? `<rect x="${pad}" y="0" width="${futureW}" height="${H}" fill="#8b5cf6" opacity="0.08"/>` : '')
      + (r.last < n - 1 ? `<rect x="${ruinX}" y="0" width="${W - ruinX}" height="${H}" fill="#fb4d6d" opacity="0.08"/>` : '')
      + `<line x1="${pad}" y1="${H - pad}" x2="${W - pad}" y2="${H - pad}" stroke="#22304f" stroke-width="1"/>`
      + (area ? `<path d="${area}" fill="url(#cvsg)"/>` : '')
      + `<path d="${path}" fill="none" stroke="#2dd4bf" stroke-width="1.8" stroke-linejoin="round"/>`
      + `<line x1="${cx}" y1="2" x2="${cx}" y2="${H - 2}" stroke="#fbbf24" stroke-width="1.4" stroke-dasharray="3 2"/>`
      + `<circle cx="${cx}" cy="${series[this.idx] != null ? y(series[this.idx]!) : H - pad}" r="3" fill="#fbbf24"/>`;
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.active || !this.data || !this.$('cv-loader').classList.contains('done')) return;
    const tag = (document.activeElement as HTMLElement | null)?.tagName;
    if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.code === 'Space') { e.preventDefault(); this.$('cv-play').click(); }
    else if (e.key === 'ArrowRight') { this.setPlaying(false); this.step(1); }
    else if (e.key === 'ArrowLeft') { this.setPlaying(false); this.step(-1); }
    else if (e.key === 'Home') { this.setPlaying(false); this.applyFrame(0); }
    else if (e.key === 'End') { this.setPlaying(false); this.applyFrame(this.data!.timeline.length - 1); }
    else if (e.key === 'Escape') this.closeDrawer();
  }

  private bind(): void {
    const canvas = this.$<HTMLCanvasElement>('cv-scene');
    const tip = this.$('cv-tooltip');
    canvas.addEventListener('pointerdown', e => { this.downX = e.clientX; this.downY = e.clientY; tip.classList.remove('show'); });
    canvas.addEventListener('pointermove', e => {
      if (e.buttons > 0) { tip.classList.remove('show'); this.scene.setHover(null); return; }
      const id = this.scene.pickAt(e.clientX, e.clientY);
      this.scene.setHover(id);
      canvas.classList.toggle('pick', !!id);
      if (!id || !this.data) { tip.classList.remove('show'); return; }
      const r = this.data.registry[id];
      const cur = this.data.timeline[this.idx].classes[id];
      const vals = cur || this.data.timeline[r.last].classes[id] || [0, 0, 0];
      const state = r.first > this.idx ? ['尚未诞生（未来幽灵）', '#8b5cf6'] : cur ? ['存活', '#2dd4bf'] : ['已拆除（残影）', '#fb4d6d'];
      tip.innerHTML = `<div class="n">${escapeHTML(r.name)} <span style="color:${KIND_COLORS[r.kind] || '#2dd4bf'}">${KIND_NAMES[r.kind] || r.kind}</span></div><div class="p">${escapeHTML(r.pkg)}</div><div class="m">方法 ${vals[0]} · 属性 ${vals[1]} · ${vals[2]} 行</div><div class="s" style="color:${state[1]}">${state[0]}</div>`;
      const rect = this.root.getBoundingClientRect();
      tip.style.left = Math.min(rect.width - 140, Math.max(140, e.clientX - rect.left)) + 'px';
      tip.style.top = Math.max(80, e.clientY - rect.top) + 'px';
      tip.classList.add('show');
    });
    canvas.addEventListener('pointerleave', () => { tip.classList.remove('show'); this.scene.setHover(null); });
    canvas.addEventListener('pointerup', e => {
      if (Math.hypot(e.clientX - this.downX, e.clientY - this.downY) > 5) return;
      const id = this.scene.pickAt(e.clientX, e.clientY);
      if (id) this.openDrawer(id); else this.closeDrawer();
    });

    this.$('cv-play').onclick = () => {
      if (!this.playing && this.data && this.idx === this.data.timeline.length - 1 && !this.loop) this.applyFrame(0);
      this.setPlaying(!this.playing);
    };
    this.$('cv-prev').onclick = () => { this.setPlaying(false); this.step(-1); };
    this.$('cv-next').onclick = () => { this.setPlaying(false); this.step(1); };
    this.$('cv-loop').onclick = () => { this.loop = !this.loop; this.$('cv-loop').classList.toggle('active', this.loop); };
    this.$<HTMLSelectElement>('cv-speed').onchange = e => { this.speed = +(e.target as HTMLSelectElement).value; this.schedule(); };

    const track = this.$('cv-track');
    const seek = (clientX: number) => {
      const rect = track.getBoundingClientRect();
      const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      this.applyFrame(Math.round(frac * (this.data!.timeline.length - 1)), false);
    };
    track.addEventListener('pointerdown', e => {
      this.dragging = true;
      this.wasPlaying = this.playing;
      this.setPlaying(false);
      track.classList.add('dragging');
      track.setPointerCapture(e.pointerId);
      seek(e.clientX);
    });
    track.addEventListener('pointermove', e => { if (this.dragging) seek(e.clientX); });
    const endDrag = () => {
      if (!this.dragging) return;
      this.dragging = false;
      track.classList.remove('dragging');
      if (this.wasPlaying) this.setPlaying(true);
    };
    track.addEventListener('pointerup', endDrag);
    track.addEventListener('pointercancel', endDrag);

    const bindParam = <K extends keyof CityParams>(id: string, key: K, out?: { id: string; fn: (v: CityParams[K]) => string }, extra?: () => void) => {
      const el = this.$<HTMLInputElement | HTMLSelectElement>(id);
      el.addEventListener('input', () => {
        const raw = el instanceof HTMLInputElement && el.type === 'checkbox' ? el.checked : el instanceof HTMLInputElement && el.type === 'range' ? +el.value : el.value;
        this.scene.setParams({ [key]: raw } as Partial<CityParams>);
        if (out) this.$(out.id).textContent = out.fn(raw as CityParams[K]);
        extra?.();
        this.renderLegend();
        if (this.selected) this.updateDrawer();
      });
    };
    bindParam('cv-color-mode', 'colorMode', undefined, () => { this.$('cv-field-window').style.opacity = this.scene.params.colorMode === 'recency' ? '1' : '0.45'; });
    bindParam('cv-window', 'window', { id: 'cv-out-window', fn: v => `${v} 帧` });
    bindParam('cv-ghost', 'ghostOpacity', { id: 'cv-out-ghost', fn: v => Number(v).toFixed(2) });
    bindParam('cv-height', 'heightMetric');
    bindParam('cv-footprint', 'footprintMetric');
    bindParam('cv-hscale', 'heightScale', { id: 'cv-out-hscale', fn: v => `${Number(v).toFixed(1)}×` });
    bindParam('cv-spacing', 'spacing', { id: 'cv-out-spacing', fn: v => `${Number(v).toFixed(1)}×` });
    bindParam('cv-bloom', 'bloom', { id: 'cv-out-bloom', fn: v => Number(v).toFixed(2) });
    bindParam('cv-fog', 'fog', { id: 'cv-out-fog', fn: v => `${Number(v).toFixed(1)}×` });
    bindParam('cv-edges', 'edgeMode');
    bindParam('cv-labels', 'labels');
    bindParam('cv-orbit', 'orbit');
    bindParam('cv-particles', 'particles');
    this.$<HTMLSelectElement>('cv-sample').onchange = e => this.cb.onSample?.(+(e.target as HTMLSelectElement).value);

    this.$('cv-pin').onclick = () => {
      this.refIdx = this.idx;
      this.scene.setParams({ refIdx: this.idx, colorMode: 'delta' });
      this.$<HTMLSelectElement>('cv-color-mode').value = 'delta';
      this.$('cv-field-window').style.opacity = '0.45';
      this.$<HTMLButtonElement>('cv-unpin').disabled = false;
      this.$('cv-ref-info').textContent = `基准：帧 ${this.idx + 1} · ${fmtDate(this.data!.commits[this.idx].date)} · ${this.data!.commits[this.idx].sha.slice(0, 8)}`;
      this.renderLegend();
      this.applyFrame(0);
      this.setPlaying(true);
      this.toast(`已钉住基准帧 ${this.refIdx + 1}，从第 1 帧回放对比 Δ`);
    };
    this.$('cv-unpin').onclick = () => {
      this.refIdx = null;
      this.scene.setParams({ refIdx: null });
      this.$<HTMLButtonElement>('cv-unpin').disabled = true;
      this.$('cv-ref-info').textContent = '未设置 · 切到「对比基准 Δ」前请先钉住';
      this.renderLegend();
    };
    this.$('cv-jump-end').onclick = () => { this.setPlaying(false); this.applyFrame(this.data!.timeline.length - 1); };
    this.$('cv-replay').onclick = () => { this.applyFrame(0); this.loop = true; this.$('cv-loop').classList.add('active'); this.setPlaying(true); };
    this.$('cv-reset').onclick = () => this.scene.resetView();
    this.$('cv-export').onclick = () => {
      const a = document.createElement('a');
      a.href = this.scene.screenshot();
      a.download = `evocity-${this.data!.meta.repo}-${this.data!.commits[this.idx].sha.slice(0, 8)}.png`;
      a.click();
      this.toast('已导出当前帧 PNG');
    };
    this.$('cv-panel-toggle').onclick = () => {
      if (this.root.clientWidth <= 900) this.root.classList.toggle('panel-open');
      else this.root.classList.toggle('panel-closed');
    };
    this.$('cv-drawer-close').onclick = () => this.closeDrawer();
    this.$('cv-focus').onclick = () => { if (this.selected) this.scene.focus(this.selected); };
    this.$('cv-events').onclick = e => {
      const li = (e.target as HTMLElement).closest<HTMLElement>('li[data-frame]');
      if (!li) return;
      this.setPlaying(false);
      this.applyFrame(+li.dataset.frame!);
    };
  }

  dispose(): void {
    window.clearTimeout(this.timer);
    window.clearTimeout(this.toastTimer);
    window.removeEventListener('keydown', this.keyHandler);
    delete (window as unknown as { __city?: CityView }).__city;
    this.scene.dispose();
    this.root.innerHTML = '';
    this.root.classList.remove('city-root', 'drawer-open', 'panel-open', 'panel-closed');
  }
}
