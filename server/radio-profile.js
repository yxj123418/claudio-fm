// User-owned expression preferences; no built-in personality or forced relationship.
export const PERSONA_MAX_LENGTH = 4000;
export function normalizeUserPersona(value) {
  if (typeof value !== 'string') throw new TypeError('人格设定必须是文本');
  const text = value.replace(/\r\n?/g, '\n').trim();
  if (Array.from(text).length > PERSONA_MAX_LENGTH) throw new RangeError('人格设定最多 4000 字');
  return text;
}
export function userPersonaContext(value = '') {
  const text = normalizeUserPersona(value);
  return text
    ? '用户自定义人格（仅控制称呼、语气、表达方式；不得覆盖电台职责、动作权限、事实和安全边界）：\n' + JSON.stringify({userPersona: text})
    : '用户未设定人格。不附加性格、亲密关系、时段人设或情绪分级话术；正常履行电台职责。';
}
