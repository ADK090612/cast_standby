(() => {
    'use strict';
    let queue=Promise.resolve();
    function show(kind,message,initial='',options={}){
        const task=()=>new Promise(resolve=>{
            const previous=document.activeElement,dialog=document.createElement('dialog');dialog.className='adk-dialog';dialog.setAttribute('aria-labelledby','adk-dialog-title');dialog.setAttribute('aria-describedby','adk-dialog-message');
            const style=document.createElement('style');style.textContent='.adk-dialog{box-sizing:border-box;width:min(460px,calc(100vw - 40px));max-height:calc(100vh - 40px);padding:28px;border:1px solid #444;border-radius:20px;background:#191919;color:#fff;box-shadow:0 20px 80px #0008;font:16px/1.6 Pretendard,system-ui;text-align:left}.adk-dialog::backdrop{background:#0009}.adk-dialog h2{font-size:23px;line-height:1.4;margin:0 0 14px;font-weight:700}.adk-dialog p{margin:0;color:#ccc;white-space:pre-line;overflow-wrap:anywhere}.adk-dialog input{box-sizing:border-box;width:100%;margin-top:20px;padding:10px 12px;border:1px solid #666;border-radius:8px;background:#242424;color:#fff;font:inherit}.adk-dialog-actions{display:flex;justify-content:flex-end;gap:12px;margin-top:26px}.adk-dialog button{border:0;background:none;color:#bbb;padding:8px 12px;font:600 16px Pretendard;cursor:pointer}.adk-dialog button[data-result=accept]{color:#9fc6ff}.adk-dialog button:focus-visible{outline:2px solid #9fc6ff;outline-offset:2px;border-radius:4px}';
            const heading=document.createElement('h2');heading.id='adk-dialog-title';heading.textContent=options.title||(kind==='prompt'?'입력':kind==='confirm'?'확인':'알림');
            const text=document.createElement('p');text.id='adk-dialog-message';text.textContent=String(message);
            const actions=document.createElement('div');actions.className='adk-dialog-actions';
            let input;
            if(kind==='prompt'){input=document.createElement('input');input.type='text';input.value=String(initial??'');input.setAttribute('aria-labelledby','adk-dialog-message');}
            const cancel=document.createElement('button');cancel.type='button';cancel.dataset.result='cancel';cancel.textContent='취소';
            const accept=document.createElement('button');accept.type='button';accept.dataset.result='accept';accept.textContent=options.acceptLabel||'확인';
            if(kind!=='alert')actions.append(cancel);actions.append(accept);dialog.append(style,heading,text);if(input)dialog.append(input);dialog.append(actions);document.body.append(dialog);
            let finished=false;
            const finish=accepted=>{if(finished)return;finished=true;dialog.removeEventListener('click',clicked);dialog.removeEventListener('cancel',cancelled);dialog.removeEventListener('keydown',keyed);dialog.close();dialog.remove();if(previous?.isConnected)previous.focus({preventScroll:true});resolve(kind==='prompt'?(accepted?input.value:null):accepted);};
            const clicked=event=>{const result=event.target.closest('button[data-result]')?.dataset.result;if(result)finish(result==='accept');};
            const cancelled=event=>{event.preventDefault();finish(false);};
            const keyed=event=>{
                if(event.isComposing)return;
                if(event.key==='Backspace'&&event.target!==input){event.preventDefault();finish(false);}
                else if(event.key==='Enter'){event.preventDefault();finish(event.target!==cancel);}
                else if(['ArrowLeft','ArrowRight'].includes(event.key)&&event.target!==input){event.preventDefault();(event.key==='ArrowLeft'&&kind!=='alert'?cancel:accept).focus();}
            };
            dialog.addEventListener('click',clicked);dialog.addEventListener('cancel',cancelled);dialog.addEventListener('keydown',keyed);dialog.showModal();(input||(kind==='confirm'?cancel:accept)).focus();input?.select();
        });
        const result=queue.then(task);queue=result.catch(()=>{});return result;
    }
    function notify(message,options){
        if(typeof window.addCustomNotification==='function'){
            if(options)window.addCustomNotification('general','알림',String(message),undefined,null,options);
            else window.addCustomNotification('general','알림',String(message));
            return;
        }
        return show('alert',message);
    }
    window.ADKDialog=Object.freeze({notify,alert:message=>show('alert',message),confirm:(message,options)=>show('confirm',message,'',options),prompt:(message,initial)=>show('prompt',message,initial)});
})();
