"""Small single-worker job coordinator, with durable results and status."""
import threading

from .architecture_agent import analyze_architecture


class ArchitectureJobs:
    def __init__(self, store, config, model_factory=None):
        self.store, self.config = store, config
        self.model_factory = model_factory
        self.lock = threading.Lock()
        self.active = None
        self.terminal = {}

    def get_run(self, ident):
        fallback = self.terminal.get(ident)
        if fallback:
            return fallback
        return self.store.get_run(ident)

    def start(self, snapshot):
        if not self.config.api_key and self.model_factory is None:
            raise ValueError('请在项目 .env 设置 DEEPSEEK_API_KEY 后重启服务。')
        with self.lock:
            if self.active:
                current = self.get_run(self.active)
                if current['input_id'] == snapshot.input_id:
                    return current
                raise ValueError('另一个项目正在分析，请等待它结束。')
            run = self.store.create_run(snapshot, self.config.model)
            self.active = run['id']
            threading.Thread(target=self._run, args=(run['id'], snapshot), daemon=True).start()
            return run

    def _run(self, ident, snapshot):
        try:
            model = self.model_factory(snapshot) if self.model_factory else None
            def progress(data):
                # Remain running until result persistence has committed.
                self.store.update_run(ident, 'running', data)
            result = analyze_architecture(snapshot, self.config, model, progress)
            if result['status'] == 'complete':
                draft = self.store.save_draft(ident, result['plan'])
                if draft:
                    self.store.update_run(ident, 'ready', {k: v for k, v in result.items() if k != 'plan'})
            else:
                self.store.update_run(ident, result['status'], result)
        except Exception:
            # Provider errors and DB paths may contain sensitive configuration.
            failure = {'stage': '分析或保存失败，请检查本地服务后重试。'}
            try:
                self.store.update_run(ident, 'failed', failure)
            except Exception:
                self.terminal[ident] = {'id': ident, 'input_id': snapshot.input_id,
                                       'model': self.config.model, 'status': 'failed',
                                       'progress': failure, 'plan_id': None}
        finally:
            with self.lock:
                if self.active == ident:
                    self.active = None
