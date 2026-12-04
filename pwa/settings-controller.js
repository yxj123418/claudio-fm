import {clientTimeContext} from './client-time.js';
const byId = id => document.getElementById(id);
const value = id => byId(id).value;
const field = (id, text) => { byId(id).value = text || ''; };

export class SettingsView {
  constructor({loadProfile, onSaved, playSpeech}) {
    this.loadProfile = loadProfile;
    this.onSaved = onSaved;this.playSpeech=playSpeech;
    this.channel = 'official';
    this.drafts = {};
    this.dirty = false;
    this.loaded = false;
    this.loading = null;
    this.form = byId('config-form');
    this.form.addEventListener('input', event => {
      if (event.target.id === 'persona-editor') return;
      this.dirty = true;
      this.message('有未保存的更改');
      if (event.target.id.startsWith('cfg-ds-')) this.stashAi(true);
      if (event.target.id === 'cfg-ds-model') this.updateSummary();
      event.target.removeAttribute('aria-invalid');
    });
    this.form.addEventListener('change', event => { if (event.target.id === 'persona-editor') return; this.dirty = true; this.message('有未保存的更改'); });
    this.form.addEventListener('submit', event => { event.preventDefault(); this.save(); });
    document.querySelectorAll('[data-ai-channel]').forEach(button => {
      button.addEventListener('click', () => this.switchChannel(button.dataset.aiChannel));
      button.addEventListener('keydown', event => {
        const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
        if (!keys.includes(event.key) || !this.loaded) return;
        event.preventDefault();
        const channel = event.key === 'Home' ? 'official' : event.key === 'End' ? 'custom' : this.channel === 'official' ? 'custom' : 'official';
        this.switchChannel(channel);
        document.querySelector(`[data-ai-channel="${channel}"]`).focus();
      });
    });
    byId('test-ai').addEventListener('click',()=>this.testService('ai'));
    byId('test-tts').addEventListener('click',()=>this.testService('tts'));
    byId('music-login').addEventListener('click',()=>this.loginMusic());
    byId('settings-music').addEventListener('toggle',event=>{if(!event.target.open){clearTimeout(this.loginTimer);byId('music-qr').hidden=true}else this.refreshMusicStatus()});
    byId('cfg-music-provider').addEventListener('change', () => this.updateMusicFields());
    byId('ds-reset').addEventListener('click', () => {
      field('cfg-ds-base', 'https://api.deepseek.com');field('cfg-ds-model', 'deepseek-flash');
      this.stashAi(true);this.updateSummary();this.dirty = true;this.message('默认参数已恢复，保存后生效');
    });
    byId('profile-start').addEventListener('click', () => this.startOnboarding());
    byId('profile-skip').addEventListener('click', () => this.skipOnboarding());
    byId('btn-save-persona').addEventListener('click', () => this.savePersona());
    byId('persona-editor').addEventListener('input', () => { byId('persona-msg').textContent = '有未保存的人格更改'; });
    byId('settings-personal').addEventListener('toggle', async event => {
      if (!event.target.open) return;
      this.refreshOnboarding().catch(() => {});
      if (this.profileLoaded) return;
      try {
        await Promise.all([this.loadProfile(), this.loadPersona()]); this.profileLoaded = true;
      }
      catch { byId('plan-list').textContent = '偏好加载失败，请收起后重新展开'; }
    });
  }
  applyOnboarding(data) {
    const labels = {pending:'尚未建档，保存 AI 密钥后我会主动来认识你。',in_progress:'正在通过聊天了解你，2–4 轮就好。',completed:'个人档案已生成并保存在本机。',skipped:'已跳过建档，随时可以重新开始。'};
    byId('profile-status').textContent = data.lastError || labels[data.status] || labels.pending;
    if (byId('cfg-save-msg').textContent.includes('DJ 正在')) {
      if (data.status === 'completed') this.message('设置与个人档案已保存', 'success');
      else if (data.lastError) this.message('设置已保存，但建档未完成，请检查 AI 配置', 'error');
    }
    const summary = byId('profile-summary'); summary.replaceChildren();
    const profile = data.profile;
    if (profile) for (const [label,value] of [['当前时区',data.timezone||profile.timezone],['称呼',profile.nickname],['听歌习惯',profile.routines],['兴趣',profile.hobbies],['喜欢', [...(profile.favorite_artists||[]),...(profile.favorite_genres||[])]],['语种 / 氛围',[...(profile.favorite_languages||[]),...(profile.favorite_moods||[])]],['雷区',profile.dislikes],['陪伴方式',profile.companion_style]]) {
      const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=(Array.isArray(value)?value.join('、'):value)||'待后续了解';summary.append(dt,dd);
    }
    byId('profile-start').disabled = !data.configured;
    byId('profile-start').textContent = data.status === 'pending' ? '开始认识我' : '重新建档';
    byId('profile-skip').hidden = !['pending','in_progress'].includes(data.status);
  }
  async refreshOnboarding() {
    const response = await fetch('/api/onboarding/status');const data=await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || '档案读取失败');
    this.applyOnboarding(data); return data;
  }
  async startOnboarding() {
    byId('profile-start').disabled=true;
    try {
      const response=await fetch('/api/onboarding/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({force:true,...clientTimeContext()})});const data=await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || '建档启动失败');
      this.applyOnboarding(data);this.onSaved?.();
    } catch (error) { byId('profile-status').textContent=error.message;byId('profile-start').disabled=false; }
  }
  async skipOnboarding() {
    byId('profile-skip').disabled=true;
    try {
      const response=await fetch('/api/onboarding/skip',{method:'POST'});const data=await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || '跳过失败');
      await this.refreshOnboarding();this.onSaved?.();
    } catch (error) { byId('profile-status').textContent=error.message; }
    finally { byId('profile-skip').disabled=false; }
  }
  async loadPersona() {
    const response = await fetch('/api/now');
    if (!response.ok) throw new Error('人格加载失败');
    const data = await response.json();
    field('persona-editor', data.prefs?.userPersona || '');
    byId('btn-save-persona').disabled = false;
    byId('persona-editor').disabled = false;
  }
  async savePersona() {
    const button = byId('btn-save-persona'), status = byId('persona-msg');
    button.disabled = true;
    try {
      const response = await fetch('/api/prefs', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userPersona:value('persona-editor')})});
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || '人格保存失败');
      field('persona-editor', data.prefs.userPersona);
      status.textContent = data.prefs.userPersona ? '人格已保存，从下一次对话和选曲生效' : '已清空人格，仅使用电台身份；记忆和历史保留';
      this.onSaved?.();
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  }
  message(text, state = '') {
    byId('cfg-save-msg').textContent = text;
    byId('cfg-save-msg').dataset.state = state;
  }
  status(id, configured, text) {
    const node = byId(id);node.textContent = text;node.classList.toggle('ok', Boolean(configured));
  }
  async load() {
    // 页面是本机配置的唯一编辑入口；返回时保留已加载内容，避免异步刷新覆盖新输入。
    if (this.loaded) return;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      byId('cfg-save').disabled = true;
      try {
        const response = await fetch('/api/config');
        if (!response.ok) throw new Error('无法读取设置，请重新打开重试');
        this.apply((await response.json()).config);
        this.refreshOnboarding().catch(() => {});
        byId('ds-advanced').open = false;
        this.message('更改仅保存在这台电脑');
      } catch (error) { this.message(error.message, 'error'); }
      finally { byId('cfg-save').disabled = !this.loaded;this.loading = null; }
    })();
    return this.loading;
  }
  apply(cfg) {
    this.channel = cfg.deepseek.channel;
    this.drafts = Object.fromEntries(Object.entries(cfg.deepseek.profiles).map(([key, profile]) => [key, {...profile, apiKey:'', edited:false}]));
    this.renderChannel();
    for (const id of ['cfg-fish-key','cfg-ncm-cookie','cfg-weather-key','cfg-feishu-secret']) field(id, '');
    field('cfg-fish-proxy',cfg.fish.proxyUrl||'');byId('cfg-fish-local-fallback').checked=!!cfg.fish.localFallback;
    field('cfg-fish-ref', cfg.fish.referenceId);field('cfg-fish-model', cfg.fish.model || 's2.1-pro-free');
    field('cfg-music-provider', cfg.music.provider);byId('ncm-account-state').textContent=cfg.ncm.hasCookie?'凭据已保存，账号状态待验证':'可匿名使用；账号歌曲可扫码登录';
    field('cfg-weather-city', cfg.weather.city);field('cfg-feishu-id', cfg.feishu.appId);
    field('cfg-upnp-url', cfg.upnp.avTransportUrl);byId('cfg-upnp-enabled').checked = cfg.upnp.enabled;
    this.status('badge-fish', cfg.fish.configured, cfg.fish.configured ? '已配置' : '未配置');
    this.status('badge-ncm', cfg.ncm.bundled, '已内置');
    this.status('badge-weather', cfg.weather.configured, cfg.weather.configured ? cfg.weather.city : '未配置');
    this.status('badge-feishu', cfg.feishu.configured, cfg.feishu.configured ? '已配置' : '未配置');
    this.status('badge-upnp', cfg.upnp.enabled, cfg.upnp.enabled ? '已开启' : '未开启');
    this.updateMusicFields();
    this.dirty = false;this.loaded = true;this.form.dataset.loaded = 'true';
    if(byId('settings-music').open)this.refreshMusicStatus();
  }
  stashAi(edited = false) {
    if (!this.drafts[this.channel]) return;
    Object.assign(this.drafts[this.channel], {apiKey:value('cfg-ds-key'), apiBase:value('cfg-ds-base'), model:value('cfg-ds-model')});
    if (edited) this.drafts[this.channel].edited = true;
  }
  switchChannel(channel) {
    if (!this.loaded || channel === this.channel) return;
    this.stashAi();this.channel = channel;this.renderChannel();
    byId('ds-advanced').open = false;
    this.dirty = true;this.message('渠道已切换，保存后生效');
  }
  renderChannel() {
    const custom = this.channel === 'custom';const draft = this.drafts[this.channel];
    document.querySelectorAll('[data-ai-channel]').forEach(button => {
      const selected = button.dataset.aiChannel === this.channel;
      button.classList.toggle('selected', selected);button.setAttribute('aria-checked', String(selected));button.tabIndex = selected ? 0 : -1;
    });
    field('cfg-ds-key', draft.apiKey);field('cfg-ds-base', draft.apiBase);field('cfg-ds-model', draft.model);
    byId('cfg-ds-base').readOnly = !custom;
    byId('cfg-ds-key').placeholder = draft.hasApiKey ? '已保存密钥；留空保持不变' : custom ? '渠道需要鉴权时填写；本地服务可留空' : '粘贴当前渠道的 API 密钥';
    byId('cfg-ds-model').placeholder = custom ? '填写渠道提供的模型 ID' : 'deepseek-flash';
    byId('ds-key-link').hidden = custom;byId('ds-reset').hidden = custom;
    byId('ds-key-hint').textContent = draft.hasApiKey ? `当前渠道已保存密钥（${draft.maskedKey}），不会自动用于其他渠道。` : custom ? '需鉴权的渠道请填写密钥；不需要鉴权的本地服务可留空。' : '密钥仅保存在本机，不在界面回显。';
    byId('ds-base-hint').textContent = custom ? '支持服务基地址（通常以 /v1 结尾），也可粘贴完整 /chat/completions 地址。' : '官方地址固定；使用其他地址请选择自定义渠道。';
    byId('ds-channel-hint').textContent = custom ? '密钥仅发送到你填写的地址，请确认渠道可信；HTTP 地址未加密。' : '官方与自定义渠道分别保存配置，切换不会共用密钥。';
    this.status('badge-deepseek', draft.configured, draft.configured ? '已配置' : '未配置');
    for(const id of ['cfg-ds-base','cfg-ds-model']) byId(id).removeAttribute('aria-invalid');
    this.updateSummary();
  }
  updateSummary() { byId('ds-model-summary').textContent = value('cfg-ds-model') || '待设置'; }
  updateMusicFields() { byId('ncm-fields').hidden = false; }
  async testService(service){
    const button=byId('test-'+service),state=byId('test-'+service+'-state');button.disabled=true;state.textContent='正在连接…';
    try{if(this.dirty&&!await this.save()){state.textContent='请先修正配置';return}
      const response=await fetch('/api/services/test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({service}),signal:AbortSignal.timeout(60000)});const data=await response.json();
      if(!response.ok)throw new Error(data.error||data.message||'连接失败');state.textContent=service==='tts'?(data.warning||(data.connectionMode==='proxy'?'Fish 在线语音已连接（应用代理）':'Fish 在线语音已连接（直连）')):'连接正常';if(data.audioUrl)this.playSpeech?.(data.audioUrl);
    }catch(error){state.textContent=error.message}finally{button.disabled=false}
  }
  async refreshMusicStatus(){
    const revision=(this.musicStatusRevision||0)+1;this.musicStatusRevision=revision;
    byId('ncm-account-state').textContent='正在验证网易云账号…';
    try{const response=await fetch('/api/music/status',{signal:AbortSignal.timeout(12000)});const data=await response.json();if(!response.ok)throw new Error('账号验证暂不可用');if(this.musicStatusRevision!==revision)return;byId('ncm-account-state').textContent=data.message;this.status('badge-ncm',data.loggedIn,data.loggedIn?'已验证登录':data.status==='expired'?'登录已失效':'内置音源');}
    catch{if(this.musicStatusRevision===revision)byId('ncm-account-state').textContent='账号暂时无法验证，请检查网络；未删除已保存凭据';}
  }
  async loginMusic(){
    const button=byId('music-login'),state=byId('music-qr-status');clearTimeout(this.loginTimer);button.disabled=true;byId('music-qr').hidden=false;state.textContent='正在获取二维码…';
    try{const response=await fetch('/api/music/login/qr',{method:'POST'});const data=await response.json();if(!response.ok||!data.image)throw new Error(data.error||'无法取得二维码');
      byId('music-qr-image').src=data.image;state.textContent='用网易云音乐扫码，登录凭据仅保存在本机';const until=Date.now()+120000;
      const poll=async()=>{if(!byId('settings-music').open)return;if(Date.now()>until){state.textContent='二维码已过期，请重新获取';return}
        try{const check=await fetch('/api/music/login/check?key='+encodeURIComponent(data.key));const result=await check.json();if(!check.ok)throw new Error(result.error||'登录检查失败');
          if(result.loggedIn){state.textContent='凭据已保存，正在验证账号';await this.refreshMusicStatus();state.textContent=byId('ncm-account-state').textContent;this.message('网易云登录凭据已保存到本机');return}
          if(result.code===800){state.textContent='二维码已过期，请重新获取';return}state.textContent=result.code===802?'已扫码，请在手机确认':'等待扫码…';this.loginTimer=setTimeout(poll,2000);
        }catch(error){state.textContent=error.message}
      };this.loginTimer=setTimeout(poll,2000);
    }catch(error){state.textContent=error.message}finally{button.disabled=false}
  }
  focusError(name) {
    const id = {'deepseek.apiBase':'cfg-ds-base','deepseek.model':'cfg-ds-model','deepseek.apiKey':'cfg-ds-key','fish.proxyUrl':'cfg-fish-proxy','fish.localFallback':'cfg-fish-local-fallback'}[name];
    if (!id) return;
    if (name.startsWith('fish.')) byId('settings-voice').open = true;
    else if (id !== 'cfg-ds-key') byId('ds-advanced').open = true;
    byId(id).setAttribute('aria-invalid', 'true');byId(id).focus();
  }
  async save() {
    if (!this.loaded || this.saving) return;
    this.stashAi();
    if (this.channel === 'custom' && (!value('cfg-ds-base').trim() || !value('cfg-ds-model').trim())) {
      const missing = value('cfg-ds-base').trim() ? 'deepseek.model' : 'deepseek.apiBase';
      this.focusError(missing);this.message(missing.endsWith('model') ? '请填写自定义渠道的模型 ID' : '请填写自定义渠道的接口地址', 'error');return;
    }
    const profiles = Object.fromEntries(Object.entries(this.drafts).filter(([, draft]) => draft.edited).map(([key, draft]) => [key, {apiKey:draft.apiKey, apiBase:draft.apiBase, model:draft.model}]));
    const payload = {
      deepseek:{channel:this.channel, profiles},
      fish:{apiKey:value('cfg-fish-key'), referenceId:value('cfg-fish-ref'), model:value('cfg-fish-model'),proxyUrl:value('cfg-fish-proxy'),localFallback:byId('cfg-fish-local-fallback').checked},
      music:{provider:value('cfg-music-provider')},
      ncm:{cookie:value('cfg-ncm-cookie')},
      weather:{apiKey:value('cfg-weather-key'), city:value('cfg-weather-city')},
      feishu:{appId:value('cfg-feishu-id'), appSecret:value('cfg-feishu-secret')},
      upnp:{enabled:byId('cfg-upnp-enabled').checked, avTransportUrl:value('cfg-upnp-url')},
    };
    this.saving = true;byId('cfg-save').disabled = true;this.message('正在保存…');
    try {
      const response = await fetch('/api/config', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...payload,...clientTimeContext()})});
      const data = await response.json();
      if (!response.ok) { this.focusError(data.field);throw new Error(data.error || '保存失败，请重试'); }
      this.apply(data.config);this.message(data.onboardingTriggered ? '设置已保存，DJ 正在和你打招呼' : '已保存，即时生效', 'success');this.onSaved?.();return true;
    } catch(error) { this.message(error.message, 'error'); }
    finally { this.saving = false;byId('cfg-save').disabled = false; }
  }
}
