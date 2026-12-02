"""Local provider settings. Secrets never enter API status or persisted plans."""
import os
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]


@dataclass
class ModelConfig:
    api_key: str = field(default='', repr=False)
    base_url: str = 'https://api.deepseek.com'
    model: str = 'deepseek-flash'
    thinking: str = 'disabled'
    max_requests: int = 30
    max_tool_calls: int = 20
    max_output_tokens: int = 12000
    timeout: float = 120
    max_tool_chars: int = 16000
    max_read_chars: int = 80000
    max_summary_chars: int = 100000

    @classmethod
    def load(cls):
        load_dotenv(ROOT / '.env', override=False)
        cfg = cls(api_key=os.getenv('UML_API_KEY', '') or os.getenv('DEEPSEEK_API_KEY', ''),
                  base_url=os.getenv('UML_API_BASE', cls.base_url), model=os.getenv('UML_MODEL', cls.model),
                  thinking=os.getenv('UML_THINKING', 'disabled'))
        for name, env in [('max_requests', 'UML_MAX_REQUESTS'), ('max_tool_calls', 'UML_MAX_TOOL_CALLS'),
                          ('max_output_tokens', 'UML_MAX_OUTPUT_TOKENS'), ('max_tool_chars', 'UML_MAX_TOOL_CHARS'),
                          ('max_read_chars', 'UML_MAX_READ_CHARS'), ('max_summary_chars', 'UML_MAX_SUMMARY_CHARS')]:
            setattr(cfg, name, int(os.getenv(env, str(getattr(cfg, name)))))
        cfg.timeout = float(os.getenv('UML_REQUEST_TIMEOUT', '120'))
        if cfg.thinking not in ('enabled', 'disabled') or min(cfg.max_requests, cfg.max_tool_calls, cfg.max_output_tokens, cfg.timeout, cfg.max_tool_chars, cfg.max_read_chars, cfg.max_summary_chars) <= 0:
            raise ValueError('模型配置无效：限额必须为正数，UML_THINKING 为 enabled 或 disabled。')
        return cfg

    def public(self):
        return {'model': self.model, 'configured': bool(self.api_key), 'maxRequests': self.max_requests,
                'maxToolCalls': self.max_tool_calls, 'thinking': self.thinking}
