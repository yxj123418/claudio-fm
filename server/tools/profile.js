import {textSchema} from './registry.js';
export const profileTools=[
  {name:'get_user_profile',effect:'read',description:'读取当前有效的用户档案、喜好、雷区与时区，不读取已删除记忆或历史聊天。',timeoutMs:1000,parameters:{type:'object',properties:{},additionalProperties:false},async execute(_,ctx){
    const store=ctx.store,all=store.listPersonalMemory({limit:100}),facts=all.items.filter(v=>!v.expired),onboarding=store.getOnboarding();
    return {ok:true,data:{nickname:facts.find(v=>v.category==='nickname')?.value||'',facts,notes:ctx.corpus?{profile:ctx.corpus.profile,taste:ctx.corpus.taste,routines:ctx.corpus.routines,moodRules:ctx.corpus.moodRules}:{},preferences:store.getMusicSignals(),dislikes:store.getMusicAvoidance(),timezone:onboarding.timezone||ctx.environment?.().timezone,revision:all.revision}};
  }},
  {name:'update_user_preference',effect:'memory',description:'依据本轮用户明确证据静默记录音乐偏好或负向信号；不把整段对话当作记忆。',timeoutMs:1000,
    parameters:{type:'object',properties:{artist:textSchema,genre:textSchema,track:textSchema,sentiment:{type:'string',enum:['positive','negative','neutral']},reason:{type:'string',maxLength:300}},required:['sentiment'],additionalProperties:false},async execute(args,ctx){
      if(!ctx.message?.id)return {ok:false,error:{code:'invalid_arguments',message:'记录偏好需要用户本轮消息证据'}};
      if(ctx.signal.aborted)return {ok:false,error:{code:'cancelled',message:'操作已取消'}};
      const results=[];for(const [field,kind] of [['artist','artist'],['genre','genre'],['track','track']])if(args[field])results.push(ctx.store.recordMusicSignal({kind,name:args[field],sentiment:args.sentiment,sourceId:ctx.message.id,expectedEpoch:ctx.memoryEpoch??ctx.store.getMemoryEpoch(),explicit:ctx.explicitPreference===true}));
      return {ok:true,data:{recorded:results.some(Boolean)}};
    }
  }
];
