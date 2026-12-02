import type {Commit} from './types';

export type HistoryPage = {commits: Commit[]; nextOffset: number | null; shallow: boolean};

const colors = ['#21798d', '#7359ac', '#bd7a2b', '#3e7cbb', '#b05f79', '#54865c'];

function rowGraph(commit: Commit, lanes: (string | null)[]) {
  let lane = lanes.indexOf(commit.sha);
  const expected = lane >= 0;
  if (lane < 0) {
    lane = lanes.indexOf(null);
    if (lane < 0) lane = lanes.length;
    lanes[lane] = commit.sha;
  }
  const before = [...lanes];
  lanes[lane] = null;
  const parents = commit.parents.map((sha, i) => {
    let index = lanes.indexOf(sha);
    if (index < 0) {
      index = i === 0 ? lane : lanes.indexOf(null);
      if (index < 0) index = lanes.length;
      lanes[index] = sha;
    }
    return index;
  });
  while (lanes.length && lanes.at(-1) === null) lanes.pop();

  const x = (column: number) => 8 + column * 12;
  const width = Math.max(before.length, lanes.length) * 12 + 5;
  const color = (column: number) => colors[column % colors.length];
  const line = (from: number, start: number, to: number, end: number, col: number) =>
    `<path d="M${x(from)} ${start} L${x(to)} ${end}" stroke="${color(col)}"/>`;
  const pending = before.map((sha, col) => sha && col !== lane ? line(col, 0, col, 42, col) : '').join('');
  const incoming = expected ? line(lane, 0, lane, 21, lane) : '';
  const outgoing = parents.map(parent => line(lane, 21, parent, 42, parent)).join('');
  return `<svg aria-hidden="true" width="${width}" height="42" fill="none" stroke-width="1.6" viewBox="0 0 ${width} 42">${pending}${incoming}${outgoing}<circle cx="${x(lane)}" cy="21" r="3.6" fill="${color(lane)}"/></svg>`;
}

export class HistoryPanel {
  private commits: Commit[] = [];
  private offset: number | null = 0;
  private repo = '';
  private current = '';
  private loading = false;
  private shallow = false;
  private generation = 0;
  private error = '';
  private rows: HTMLElement;
  private status: HTMLElement;
  private more: HTMLButtonElement;

  constructor(private host: HTMLElement, private select: (commit: Commit) => void,
              private fetchPage: (repo: string, offset: number, refresh: boolean) => Promise<HistoryPage>) {
    host.innerHTML = `
      <div class="panel-title"><h2>提交历史</h2><button id="refresh-history">刷新提交树</button></div>
      <div class="history-rows" aria-label="Git 提交"></div>
      <div class="history-footer"><span role="status"></span><button id="more-history">加载更早提交</button></div>`;
    this.rows = host.querySelector('.history-rows')!;
    this.status = host.querySelector('[role=status]')!;
    this.more = host.querySelector('#more-history')!;
    this.more.onclick = () => void this.load();
    host.querySelector<HTMLButtonElement>('#refresh-history')!.onclick = () => void this.load(true);
  }

  setRepo(repo: string, sha: string) {
    this.generation++;
    this.repo = repo;
    this.current = sha;
    this.commits = [];
    this.offset = 0;
    this.loading = false;
    this.shallow = false;
    this.error = '';
    this.render();
    if (!this.host.hidden) void this.load();
  }

  show() {
    this.host.hidden = !this.host.hidden;
    if (!this.host.hidden && this.commits.length === 0) void this.load();
    return !this.host.hidden;
  }

  setCurrent(sha: string) {
    this.current = sha;
    for (const button of this.rows.querySelectorAll('button')) {
      button.setAttribute('aria-current', button.dataset.sha === sha ? 'true' : 'false');
    }
  }

  private async load(refresh = false) {
    if (!this.repo || this.loading || (!refresh && this.offset === null)) return;
    const ticket = ++this.generation;
    this.loading = true;
    this.error = '';
    this.renderStatus();
    try {
      const result = await this.fetchPage(this.repo, refresh ? 0 : this.offset!, refresh);
      if (ticket !== this.generation) return;
      this.commits = refresh ? result.commits : [...this.commits, ...result.commits];
      this.offset = result.nextOffset;
      this.shallow = result.shallow;
      this.render();
    } catch (error) {
      if (ticket === this.generation) this.error = (error as Error).message;
    } finally {
      if (ticket === this.generation) {
        this.loading = false;
        this.renderStatus();
      }
    }
  }

  private renderStatus() {
    this.status.textContent = this.error || (this.loading ? '正在读取提交…' :
      this.shallow ? '浅克隆 · 仅显示本地可读历史' : `已加载 ${this.commits.length} 个提交`);
    this.more.hidden = this.offset === null;
    this.more.disabled = this.loading;
  }

  private render() {
    const lanes: (string | null)[] = [];
    const fragment = document.createDocumentFragment();
    for (const commit of this.commits) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'history-commit';
      row.dataset.sha = commit.sha;
      row.setAttribute('aria-current', String(commit.sha === this.current));
      row.title = `${commit.sha}\n${commit.subject}\n${commit.date}\n父提交：${commit.parents.join(', ') || '无'}`;
      row.innerHTML = rowGraph(commit, lanes);
      const body = document.createElement('span');
      const subject = document.createElement('strong');
      const detail = document.createElement('small');
      subject.textContent = commit.subject || '无提交说明';
      detail.textContent = [commit.sha.slice(0, 8), commit.date.slice(0, 10), commit.refs,
        commit.parents.length > 1 ? `合并 · ${commit.parents.length} 个父提交` : ''].filter(Boolean).join(' · ');
      body.append(subject, detail);
      row.append(body);
      row.onclick = () => this.select(commit);
      fragment.append(row);
    }
    this.rows.replaceChildren(fragment);
    this.renderStatus();
  }
}
