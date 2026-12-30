'use strict';
const { contextBridge, ipcRenderer, webFrame, webUtils } = require('electron');
const on = (ch) => (cb) => { ipcRenderer.on(ch, (_e, ...a) => cb(...a)); };
const send = (ch) => (...a) => ipcRenderer.send(ch, ...a);
const call = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);

contextBridge.exposeInMainWorld('wt', {
  init: call('init'),
  zoom: (f) => webFrame.setZoomFactor(f),
  pathForFile: (f) => webUtils.getPathForFile(f),
  settings: { save: call('settings:save'), openFile: send('settings:open'), onChange: on('settings:changed') },
  state: { write: send('state:write') },
  pty: {
    spawn: call('pty:spawn'), write: send('pty:write'), resize: send('pty:resize'), ack: send('pty:ack'), kill: send('pty:kill'),
    cwd: call('pty:cwd'), detach: call('pty:detach'), attach: call('pty:attach'),
    onData: on('pty:data'), onExit: on('pty:exit'),
  },
  win: {
    ready: call('win:ready'), minimize: send('win:minimize'), toggleMaximize: send('win:maximize'), destroy: send('win:destroy'),
    closeAck: send('win:close-ack'), fullscreen: send('win:fullscreen'), alwaysOnTop: send('win:top'), flash: send('win:flash'),
    title: send('win:title'), backdrop: send('win:backdrop'), create: send('win:create'), quit: send('win:quit'), hide: send('win:hide'),
    onState: on('win:state'), onCloseRequest: on('win:close-request'), onBounds: on('win:bounds'), onOpenTab: on('win:open-tab'), onQuake: on('win:quake'),
  },
  sys: {
    wallpaper: call('sys:wallpaper'), fonts: call('sys:fonts'), pickFile: call('sys:pick'), saveText: call('sys:save-text'),
    openExternal: send('sys:open'), readClipboard: call('clip:read'), writeClipboard: send('clip:write'),
  },
});
