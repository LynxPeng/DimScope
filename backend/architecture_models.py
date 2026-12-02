"""Model output is untrusted; enforce complete membership and source evidence."""
from pydantic import BaseModel, ConfigDict, Field, ValidationError


class StrictModel(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)


class Evidence(StrictModel):
    path: str = Field(min_length=1, max_length=1000)
    start_line: int = Field(ge=1)
    end_line: int = Field(ge=1)
    sha: str | None = Field(default=None, pattern=r'^[0-9a-f]{40}(?:[0-9a-f]{24})?$')


class Layer(StrictModel):
    id: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=120)
    responsibility: str = Field(min_length=1, max_length=2000)
    order: int = Field(ge=0, description='从底到顶排序，必须从 0 开始连续编号：0,1,2,...。不是 1 开始。')


class Assignment(StrictModel):
    module_id: str = Field(max_length=1000)
    layer_id: str = Field(min_length=1, max_length=80)
    reason: str = Field(min_length=1, max_length=3000)
    evidence: list[Evidence] = Field(min_length=1, max_length=8)


class ArchitecturePlan(StrictModel):
    layers: list[Layer] = Field(min_length=1, max_length=40)
    assignments: list[Assignment] = Field(max_length=1500)
    unresolved: list[str] = Field(default_factory=list, max_length=1500)


class SupplementPlan(ArchitecturePlan):
    # A dependency baseline can have one occupied layer per Demo class.
    layers: list[Layer] = Field(min_length=1, max_length=640)


def parse_plan(data, schema=ArchitecturePlan):
    try:
        plan = schema.model_validate(data)
    except ValidationError as exc:
        # Do not persist provider-supplied raw values in an exception report.
        raise ValueError('方案格式不正确：' + '; '.join('.'.join(map(str, e['loc'])) + ': ' + e['msg'] for e in exc.errors(include_input=False)[:10])) from None
    if plan.unresolved:
        raise ValueError('仍有未确定模块：' + ', '.join(plan.unresolved)[:2000])
    layers = {layer.id for layer in plan.layers}
    orders = [layer.order for layer in plan.layers]
    if len(layers) != len(plan.layers) or sorted(orders) != list(range(len(plan.layers))):
        raise ValueError(f'层 ID 必须唯一，层顺序须为从 0 开始的连续整数。收到 {orders}，应为 {list(range(len(plan.layers)))}。')
    return plan


def validate_plan(data, snapshot):
    plan = parse_plan(data)
    ids = [a.module_id for a in plan.assignments]
    required = set(snapshot.modules)
    if set(ids) != required or len(ids) != len(required):
        raise ValueError('模块归属必须完整且唯一。缺少：' + ', '.join(sorted(required - set(ids)))[:1600] + '；未知或重复模块也不允许。')
    layers = {layer.id for layer in plan.layers}
    if layers != {a.layer_id for a in plan.assignments}:
        raise ValueError('层引用无效或存在没有模块的空层。')
    for assignment in plan.assignments:
        module = snapshot.modules[assignment.module_id]
        own_paths = module.get('paths', [module['path']])
        if not any(e.path in own_paths for e in assignment.evidence):
            raise ValueError(f'{assignment.module_id} 缺少本模块源码依据。')
        for evidence in assignment.evidence:
            count = max(1, len(snapshot.files.get(evidence.path, '').splitlines()))
            if (evidence.sha not in (None, snapshot.commit) or evidence.path not in snapshot.files
                    or not evidence.start_line <= evidence.end_line <= count):
                raise ValueError(f'{assignment.module_id} 的源码依据位置无效。')
    return plan.model_dump(exclude_none=True)
