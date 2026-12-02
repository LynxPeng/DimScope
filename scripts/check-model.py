"""One bounded real tool-call roundtrip; prints no keys or provider response bodies."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.model_config import ModelConfig
from openai import OpenAI

cfg = ModelConfig.load()
if not cfg.api_key:
    raise SystemExit('Missing DEEPSEEK_API_KEY in environment or project .env')
tool = {'type': 'function', 'function': {'name': 'read_module', 'description': 'Read the requested module.',
        'parameters': {'type': 'object', 'properties': {'module': {'type': 'string'}}, 'required': ['module']}}}
with OpenAI(api_key=cfg.api_key, base_url=cfg.base_url, max_retries=0, timeout=cfg.timeout) as client:
    messages = [{'role': 'user', 'content': 'Call read_module for example.storage, then return JSON with module and layer strings.'}]
    try:
        first = client.chat.completions.create(model=cfg.model, messages=messages, tools=[tool],
                    tool_choice={'type': 'function', 'function': {'name': 'read_module'}},
                    max_tokens=512, extra_body={'thinking': {'type': 'disabled'}})
        message = first.choices[0].message
        assert message.tool_calls and message.tool_calls[0].function.name == 'read_module'
        messages.append(message.model_dump(exclude_none=True))
        for call in message.tool_calls:
            messages.append({'role': 'tool', 'tool_call_id': call.id, 'content': 'Module example.storage persists records using SQLite.'})
        second = client.chat.completions.create(model=cfg.model, messages=messages, max_tokens=512,
                    response_format={'type': 'json_object'}, extra_body={'thinking': {'type': 'disabled'}})
        payload = json.loads(second.choices[0].message.content)
        assert isinstance(payload.get('module'), str) and isinstance(payload.get('layer'), str)
        print(json.dumps({'model': cfg.model, 'toolRoundtrip': True, 'jsonOutput': True,
                          'promptTokens': first.usage.prompt_tokens + second.usage.prompt_tokens,
                          'completionTokens': first.usage.completion_tokens + second.usage.completion_tokens}))
    except Exception as exc:
        print(json.dumps({'model': cfg.model, 'errorType': type(exc).__name__, 'status': getattr(exc, 'status_code', None)}))
        raise SystemExit(1)
