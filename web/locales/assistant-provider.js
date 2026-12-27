export const providerMessages = {
  'zh-CN': {
    noProgress: '助手连续重复查询，未获得新信息。请补充目标后重试。',
    instruction: '请输入 1–2000 字的战术指令。',
    settings: '请填写有效的模型名称和 API Key。',
    unsupported: '此服务商不支持浏览器直连。',
    invalid: '模型未能生成可用的修改。已有战术和待确认修改已保留，请重试本轮。',
    network: '无法连接模型服务。请检查网络和服务商的浏览器跨域设置。',
    timeout: '模型响应超时。请稍后重试，或将复杂指令拆分为几步。',
    authentication: '模型服务验证失败。请在模型设置中检查 API Key 是否正确、是否已过期。',
    permission: '当前账号无权使用此模型。请检查模型访问权限，或切换模型。',
    quota: '模型服务账户的可用额度不足。请检查余额和用量限制。',
    notFound: '找不到所选模型或服务地址。请核对模型名称和 API 地址。',
    requestFormat: '模型服务未接受请求。请核对模型名称、接口协议和工具调用支持。',
    tooLarge: '请求内容过大。请缩短指令，或分几次调整战术。',
    rateLimit: '模型请求过于频繁。请稍后重试，若仍受限请检查账户额度。',
    unavailable: '模型服务暂时不可用，请稍后重试。',
    truncated: '模型回复不完整。请将修改拆分成几个较小的步骤后重试。',
    refused: '模型未接受这条指令。请换个说法，说明要调整的球员或战术。',
    invalidResponse: '无法解析模型回复。请重试，若仍失败请检查模型是否支持工具调用。',
    failed: '模型请求失败。请稍后重试，若仍失败请检查模型设置。',
    operationErrors: {
      'Invalid result format.': '模型返回的结果格式不正确。已有修改已保留，可重试本轮。',
      'Resolve every referenced player before previewing or submitting.': '模型尚未确认操作对象。已有修改已保留，可重试本轮或在战术板选中目标。',
      'The referenced editor object does not exist.': '提案引用的对象已不存在。请重新选择目标并生成预览，已有战术已保留。',
      'The referenced ball player does not exist.': '球权提案引用的球员已不存在，请重新选择持球或接球球员。',
      'Read the current board before preparing editor commands.': '模型尚未读取当前战术，请重试本轮。',
      'Expected 1–20 operations.': '一次修改需要包含 1 至 20 个操作。',
      'A group block requires 1–11 players.': '一次多人阻挡需要选择 1 至 11 名球员。',
      'A group block cannot target one route ID.': '多人阻挡不能共同指定一条路线。',
      'Block targets must be opponents.': '阻挡目标必须是对方球员。',
      'Invalid alignment.': '球员站位参数无效。',
      'Invalid annotation.': '注释内容无效，请使用 1 至 200 个字符。',
      'Invalid block targets.': '请选择 1 至 6 名不同的阻挡目标。',
      'Invalid blocking scheme.': '阻挡方案或方向无效。',
      'Invalid motion.': '开球前移动的类型或方向无效。',
      'Invalid movement.': '球员移动距离无效。',
      'Invalid operation.': '模型返回的修改参数不完整。已有修改已保留，可重试本轮。',
      'Invalid defensive formation or mode.': '防守阵型或操作无效，当前支持添加或明确重置 4–3 防守。',
      'A reference diagram has no editable player coordinates.': '原图战术没有可编辑球员坐标，请先选择可编辑战术。',
      'This play already has defenders. Explicitly request a reset to replace them.': '当前战术已有防守球员。如需替换，请明确要求重置 4–3 防守。',
      'Adding a full 11-player 4-3 defense would exceed 40 player markers.': '添加完整的 11 人 4–3 防守后将超过 40 个球员标记，请先移除部分球员。',
      'Invalid pass timing.': '传球时间无效，接球时间须晚于出手时间。',
      'Invalid route concept or depth.': '路线概念或深度无效，请提供 0 至 40 码以内的有效深度。',
      'Invalid route waypoints.': '路线落点无效，请选择场内的 1 至 199 个后续落点。',
      'Invalid timing.': '路线的延迟或持续时间无效。',
      'Invalid zone.': '防守区域类型或方向无效。',
      'Moving the route would put a waypoint outside the field.': '移动后路线会超出球场范围，请缩小移动距离。',
      'No active route.': '球员没有可修改的路线。',
      'Player not found on this play.': '未在当前战术中找到球员。',
      'Route limit reached.': '战术路线已达上限，请先删除路线。',
      'Route break direction conflicts with its concept.': '指定的折向与路线概念冲突，请确认概念或折向。',
      'The route starts on the center line. Use waypoints to specify a left or right break.': '路线从中线起跑，请用落点指定向左或向右折。',
      'The selected route does not belong to this player.': '所选路线不属于该球员。',
      'Unsupported operation.': '当前不支持此类修改。',
    },
  },
  en: {
    noProgress: 'The assistant repeated queries without finding new information. Clarify the target and try again.',
    instruction: 'Enter a board instruction of 1–2000 characters.',
    settings: 'Enter a valid model ID and API key.',
    unsupported: 'This provider is unavailable in the browser.',
    invalid: 'The model returned an invalid operation. Your play and pending changes are preserved. Retry this turn.',
    network: 'Could not reach the provider. Check the connection and browser CORS settings.',
    timeout: 'The provider timed out. Try again later or split the instruction into smaller steps.',
    authentication: 'Authentication failed. Check that the API key in model settings is correct and has not expired.',
    permission: 'Your account cannot use this model. Check your access permissions or choose another model.',
    quota: 'The provider reports insufficient credit. Check your balance and usage limits.',
    notFound: 'The model or endpoint was not found. Check the model ID and API URL.',
    requestFormat: 'The provider rejected this request. Check the model ID, protocol and tool support.',
    tooLarge: 'This request is too large. Shorten the instruction or edit the play in smaller steps.',
    rateLimit: 'Too many requests. Try again later. If the limit persists, check your quota.',
    unavailable: 'The model service is temporarily unavailable. Try again later.',
    truncated: 'The model response was incomplete. Split the request into smaller steps and try again.',
    refused: 'The model declined this instruction. Try describing the player or play you want to adjust.',
    invalidResponse: 'The model response could not be read. Try again, then check whether the model supports tool calls.',
    failed: 'The model request failed. Try again later. If it keeps failing, check the model settings.',
    operationErrors: {},
  },
};

// This is the workspace's own request window, independent of provider credits.
export function workspaceLimitMessage(locale, seconds) {
  const wait = Number.isInteger(seconds) && seconds >= 1 && seconds <= 60 ? seconds : 60;
  return locale === 'en'
    ? `Too many AI requests. Try again in ${wait} ${wait === 1 ? 'second' : 'seconds'}.`
    : `AI 请求较多，请在 ${wait} 秒后重试。`;
}

export function workspaceLimitError(locale, status, payload) {
  if (status !== 429 || payload?.code !== 'ai_rate_limit') return null;
  return Object.assign(new Error(workspaceLimitMessage(locale, payload.retryAfter)), {
    status, code:'ai_rate_limit', retryAfter:payload.retryAfter,
  });
}

const httpMessages = {
  400:'requestFormat', 401:'authentication', 402:'quota', 403:'permission', 404:'notFound',
  408:'timeout', 413:'tooLarge', 422:'requestFormat', 429:'rateLimit', 504:'timeout',
};

export function providerFailureMessage(locale, status, data) {
  const lang = providerMessages[locale === 'en' ? 'en' : 'zh-CN'];
  // A provider may echo the request in its error. Only use recognized codes
  // to choose local copy, including when the Worker forwards this error.
  const noCredit = status === 429 && [data?.error?.code, data?.error?.type].includes('insufficient_quota');
  const key = noCredit ? 'quota' : httpMessages[status] || (status >= 500 ? 'unavailable' : 'failed');
  return lang[key] + ' (HTTP ' + status + ')';
}
