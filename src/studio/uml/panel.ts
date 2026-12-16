import type { Diagram } from '../diagram.ts';
import { keyword, modeOf, relations } from './schema.ts';
import { toPlantUml } from './text.ts';
import { applyPlantUml } from './sync.ts';

export const examples: Record<string, string> = {
  class: 'class Order {\n  + id: int\n  + submit()\n}\nclass Item\nOrder "1" *-- "1..*" Item : items',
  object: 'object "order : Order" as o {\n  id = 42\n}\nobject "item : Item" as i\no -- i',
  component: 'component Service\ninterface API\nService ..|> API',
  deployment: 'node Server\nartifact App\nApp ..> Server : <<deploy>>',
  package: 'package UI\npackage Core\nUI ..> Core : <<import>>',
  composite: 'part CPU\nport Bus\nCPU -- Bus',
  profile: 'stereotype Service\nmetaclass Class\nService --|> Class : <<extension>>',
  usecase: 'actor 客户\nusecase 下单\nusecase 支付\n客户 -- 下单\n下单 ..> 支付 : <<include>>',
  activity: 'start\n:检查库存;\n:生成订单;\nstop',
  state: '[*] --> 待支付\n待支付 --> 已支付 : 支付成功\n已支付 --> [*]',
  sequence: 'participant Client\nparticipant Server\nClient -> Server : request()\nServer --> Client : result',
  communication: 'object Client\nobject Server\nClient -> Server : 1. request\nServer --> Client : 2. result',
  overview:
    'initial 开始\ninteraction 登录\ninteraction 购买\nfinal 完成\n开始 --> 登录\n登录 --> 购买\n购买 --> 完成',
  timing:
    'robust CPU\nbinary IRQ\n@0\nCPU is idle\nIRQ is 0\n@10\nCPU is running\nIRQ is 1\n@20\nIRQ is 0\nIRQ@10 -> CPU@10 : wake',
};

export function umlPanel(doc: Diagram) {
  const mode = modeOf(doc)!;
  return `<form class="uml-editor">
    <div class="uml-source"><label for="uml-source">PlantUML · ${mode.title}</label>
      <textarea id="uml-source" spellcheck="false" autocapitalize="off" autocomplete="off" autofocus></textarea>
    </div>
    <aside><h4>可用元素</h4><code>${mode.kinds.map(keyword).join('  ')}</code>
      <h4>关系</h4>${mode.links
        .map((k) => {
          const [name, op] = relations.get(k)!;
          return `<p><code>${op.replaceAll('<', '&lt;')}</code> ${name}</p>`;
        })
        .join('')}
      <h4>保留布局</h4><p>改名时保留 as 后的别名。已有节点保留位置和尺寸，新节点自动避让。</p>
      <p>支持常用 PlantUML 语法及 DimScope 扩展。Ctrl + Enter 应用，Esc 取消。</p>
      <button type="button" name="example">载入示例代码</button>
    </aside>
    <div class="actions"><output aria-live="polite"></output><button type="button" name="cancel">取消</button>
    <button type="button" name="check">检查</button><button type="submit" class="primary">应用到图表</button></div>
  </form>`;
}

export function bindUmlPanel(
  modal: HTMLDialogElement,
  doc: Diagram,
  apply: (result: ReturnType<typeof applyPlantUml>) => void,
) {
  const form = modal.querySelector('form')!;
  const field = form.querySelector('textarea')!;
  const output = form.querySelector('output')!;
  const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const initial = toPlantUml(doc);
  field.value = initial;
  field.setSelectionRange(0, 0);
  let confirmed = false;
  field.oninput = () => {
    output.value = '';
    confirmed = false;
    submit.textContent = '应用到图表';
  };
  form.querySelector<HTMLButtonElement>('[name=example]')!.onclick = () => {
    field.value = '@startuml\n' + examples[doc.mode!] + '\n@enduml';
    field.dispatchEvent(new Event('input'));
    field.focus();
    field.setSelectionRange(0, 0);
    form.querySelector('aside')!.scrollTop = 0;
  };
  form.querySelector<HTMLButtonElement>('[name=cancel]')!.onclick = () => modal.close();
  function check(commit: boolean) {
    try {
      if (commit && initial === field.value) return modal.close();
      const result = applyPlantUml(doc, field.value);
      const { added, removed, removedLinks } = result;
      output.className = '';
      output.value = `新增 ${added.size} 个节点，移除 ${removed} 个节点、${removedLinks} 条关系`;
      if (!commit) return;
      if (!confirmed && (removed || removedLinks)) {
        confirmed = true;
        submit.textContent = '确认移除并应用';
        return;
      }
      apply(result);
      modal.close();
    } catch (error) {
      output.className = 'invalid';
      output.value = (error as Error).message;
    }
  }
  form.querySelector<HTMLButtonElement>('[name=check]')!.onclick = () => check(false);
  form.onsubmit = (e) => {
    e.preventDefault();
    check(true);
  };
  field.onkeydown = (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (!e.repeat) check(true);
    }
  };
}
