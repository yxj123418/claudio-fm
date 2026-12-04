const BINDINGS=[['Control+Alt+Up','volume-up'],['Control+Alt+Down','volume-down'],['Control+Alt+M','volume-mute']];
function registerVolumeShortcuts(globalShortcut,send) {
  let destroyed=false;
  const dispatch=action=>{if(destroyed||!BINDINGS.some(([,name])=>name===action))return false;send(action);return true};
  const bindings=BINDINGS.map(([accelerator,action])=>{let registered=false;try{registered=globalShortcut.register(accelerator,()=>dispatch(action))===true}catch{}return {accelerator,action,registered}});
  return {bindings,dispatch,destroy(){if(destroyed)return;destroyed=true;for(const binding of bindings)if(binding.registered)globalShortcut.unregister(binding.accelerator)}};
}
module.exports={registerVolumeShortcuts};
