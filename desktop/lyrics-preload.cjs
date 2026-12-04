const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('claudioLyrics',{
 gesture:data=>{if(data&&['start','move','end'].includes(data.phase)&&Number.isInteger(data.pointerId))ipcRenderer.send('widget:lyrics-gesture',data)},
 resize:size=>ipcRenderer.invoke('widget:lyrics-resize',size),
 fit:size=>ipcRenderer.invoke('widget:lyrics-fit',size),
 state:()=>ipcRenderer.invoke('widget:lyrics-state'),
 configure:patch=>ipcRenderer.invoke('widget:lyrics-configure',patch),
 action:name=>{if(['visual','style','reset-size','close','orientation','settings','settings-close'].includes(name))ipcRenderer.send('widget:lyrics-action',name)},
 onUpdate:callback=>{const listener=(_event,data)=>callback(data);ipcRenderer.on('widget:lyrics-update',listener);return ()=>ipcRenderer.removeListener('widget:lyrics-update',listener)},
});
