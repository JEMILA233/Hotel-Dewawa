// Private conversations. Only the hotel server decides which messages a guest can read.
(() => {
    const $=id=>document.getElementById(id);
    // On a dashboard page the inbox link takes the guest to the same private dialog.
    if ($('dashboard-unread')) {
        async function updateCount() {
            if (document.hidden) return;
            try {
                const result=await request('inbox');
                const count=result.items.reduce((sum,item)=>sum+item.unread,0);
                $('dashboard-unread').textContent=count ? '('+count+' new)' : '';
            } catch { $('dashboard-unread').textContent=''; }
        }
        updateCount();
        document.addEventListener('visibilitychange',updateCount);
        setInterval(updateCount,8000);
        return;
    }
    const dialog=$('messages-dialog');
    if (!dialog) return;
    const list=$('message-list'), chat=$('conversation'), log=$('thread');
    const reply=$('guest-reply'), error=$('mail-error');
    const contact=$('contact-form');
    let current=null, lastPost=-1, lastList='', version=0, checking=false;
    let changes, sessions, dismissed='', sequence=0;
    const notice=$('reply-notice');
    function notify(items,count) {
        const unread=items.filter(item=>item.unread);
        const key=JSON.stringify(unread.map(item=>[item.access.id,item.unread,item.updated]));
        if (!count) dismissed='';
        notice.hidden=!count || dialog.open || key===dismissed;
        if (notice.hidden) return;
        const single=unread.length===1;
        const booking=single && unread[0].booking;
        const label=booking?unread[0].title:count===1?'New reply from reception':count+' new messages from reception';
        if ($('reply-count').textContent!==label) $('reply-count').textContent=label;
        $('open-reply').textContent=booking?'View booking message':single?'View reply':'Open messages';
        $('open-reply').onclick=()=>{
            openList();
            if (single) read(unread[0].access);
        };
        $('dismiss-reply').onclick=()=>{
            dismissed=key;
            notice.hidden=true;
        };
    }
    try {
        changes=new BroadcastChannel('dewawa-hotel');
        sessions=new BroadcastChannel('dewawa-guest');
    } catch {}
    const time=value=>new Date(value).toLocaleString('en-GB',{
        timeZone:'Africa/Accra',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'
    });
    function node(tag,text,cls='') {
        const n=document.createElement(tag);
        n.className=cls;
        n.textContent=text;
        return n;
    }
    async function request(path,body) {
        const options=body ? {
            method:'POST',headers:{'Content-Type':'application/json','X-Dewawa':'guest'},
            body:JSON.stringify(body)
        } : {};
        const response=await fetch('/api/contact/'+path,options);
        const result=await response.json();
        if (!response.ok) {
            const failure=new Error(result.error || 'Unable to open this conversation.');
            failure.status=response.status;
            throw failure;
        }
        return result;
    }
    function show() {
        notice.hidden=true;
        $('hotel-account').open=false;
        if (!dialog.open) dialog.showModal();
        dialog.scrollTop=0;
        $('messages-title').focus({preventScroll:true});
    }
    function row(title,sub,access,count=0) {
        const button=node('button','','thread-row');
        button.type='button';
        const summary=node('span','');
        summary.append(node('strong',title),node('small',sub));
        button.append(summary);
        if (count) button.append(node('span',count+' new','mail-count'));
        button.onclick=()=>read(access);
        $('threads').append(button);
    }
    function displayInbox(inbox) {
        const items=inbox.items.map(item=>({
            title:item.subject,sub:time(item.updated),updated:item.updated,access:{id:item.id},unread:item.unread,booking:item.booking
        }));
        $('visitor-help').hidden=!inbox.remembered;
        const hint=contact.querySelector('.reply-help');
        if (hint && hint.dataset.account!==String(inbox.signedIn)) {
            hint.dataset.account=String(inbox.signedIn);
            hint.textContent=inbox.signedIn?'Replies appear in My messages. We’ll notify you on the homepage.':
                'Replies appear in My messages on this browser for 30 days. Sign in first if you use a shared device.';
        }
        const count=items.reduce((n,item)=>n+item.unread,0);
        notify(items,count);
        for (const badge of document.querySelectorAll('[data-unread]')) {
            badge.hidden=!count;
            badge.textContent=count || '';
        }
        if (!dialog.open || list.hidden) return;
        const key=JSON.stringify(items);
        if (key===lastList) return;
        lastList=key;
        $('threads').replaceChildren();
        for (const item of items) row(item.title,item.sub,item.access,item.unread);
        if (!items.length) {
            $('threads').append(node('h3','No messages yet'),node('p',inbox.signedIn?
                'Your conversations with reception and booking confirmations will appear here.':
                'Send a message to reception or sign in to see your account inbox.'));
        }
    }
    function draw(data) {
        const latest=data.posts.at(-1).id;
        if (latest<=lastPost) return;
        lastPost=latest;
        $('messages-title').textContent=data.subject;
        log.replaceChildren();
        for (const post of data.posts) {
            const mine=post.sender==='guest';
            const item=node('article','',mine?'bubble mine':'bubble');
            item.append(node('small',(mine?'You':'Reception')+' · '+time(post.created)),node('p',post.message));
            log.append(item);
        }
        log.scrollTop=data.posts.length===1 ? 0 : log.scrollHeight;
    }
    async function read(access) {
        const stamp=++version;
        error.textContent='';
        try {
            const data=await request('read',{...access,markRead:true});
            if (version!==stamp) return;
            current=access;
            reply.reset();
            lastPost=-1;
            list.hidden=true;
            chat.hidden=false;
            show();
            draw(data);
            changes?.postMessage('read');
            refresh();
        } catch (err) {
            if (stamp===version) error.textContent=err.message;
        }
    }
    function openList() {
        version++;
        current=null;
        lastList='';
        reply.reset();
        log.replaceChildren();
        $('messages-title').textContent='My messages';
        error.textContent='';
        chat.hidden=true;
        list.hidden=false;
        show();
        refresh(true);
    }
    function form(target,send) {
        const button=target.querySelector('button');
        target.onsubmit=async e=>{
            e.preventDefault();
            if (button.disabled) return;
            button.disabled=true;
            error.textContent='';
            try { await send(Object.fromEntries(new FormData(target))); }
            catch (err) { error.textContent=err.message; }
            finally { button.disabled=false; }
        };
        button.disabled=false;
    }
    form(reply,async values=>{
        if (!current) return;
        const access=current;
        const result=await request('reply',{...access,...values,markRead:true});
        changes?.postMessage('message');
        if (current!==access) return;
        reply.reset();
        draw(result);
    });
    // The inbox opens from the homepage, booking receipt or contact success message.
    contact.addEventListener('dewawa-sent',event=>{
        const {id}=event.detail;
        if (!id) return;
        const button=node('button','View conversation','stay-link');
        button.type='button';
        button.onclick=()=>{openList();read({id});};
        contact.querySelector('.desk-status').append(button);
        refresh(true);
    });
    document.addEventListener('dewawa-open-stay',event=>{
        openList();
        read(event.detail);
    });
    $('forget-visitor').onclick=async()=>{
        if (!window.confirm('Remove access to signed-out messages and booking notifications on this browser? Reception keeps its records.')) return;
        try {
            await request('forget',{});
            changes?.postMessage('forgotten');
            clearInbox();
        } catch (err) {error.textContent=err.message;}
    };
    async function refresh(force=false) {
        if (document.hidden || (checking && !force)) return;
        const stamp=version, pass=++sequence;
        checking=true;
        try {
            if (dialog.open && current) {
                const data=await request('read',{...current,markRead:true});
                if (stamp===version && current) draw(data);
            }
            const inbox=await request('inbox');
            if (stamp===version && pass===sequence) displayInbox(inbox);
        } catch (err) {
            if ([401,404].includes(err.status) && current && stamp===version) clearInbox();
            if (dialog.open && stamp===version) error.textContent=err.message;
        } finally { if (pass===sequence) checking=false; }
    }
    for (const button of document.querySelectorAll('[data-inbox]')) button.onclick=openList;
    $('all-threads').onclick=openList;
    $('new-thread').onclick=$('close-messages').onclick=()=>dialog.close();
    dialog.onclose=()=>{
        version++;
        current=null;
        log.replaceChildren();
        $('threads').replaceChildren();
        reply.reset();
        refresh(true);
    };
    function clearInbox() {
        version++;
        notice.hidden=true;
        dismissed=lastList='';
        current=null;
        contact.querySelector('.desk-status').textContent='';
        $('threads').replaceChildren();
        log.replaceChildren();
        for (const badge of document.querySelectorAll('[data-unread]')) {
            badge.hidden=true;
            badge.textContent='';
        }
        dialog.close();
        refresh(true);
    }
    if (changes) changes.onmessage=e=>{
        if (e.data==='forgotten') clearInbox();
        else if (['reply','read','message','updated'].includes(e.data)) refresh(true);
    };
    if (sessions) sessions.onmessage=clearInbox;
    document.addEventListener('visibilitychange',()=>refresh());
    window.addEventListener('pageshow',e=>{if (e.persisted) clearInbox();});
    setInterval(()=>refresh(),4000);
    // A link to My messages can point to the page already open in this tab.
    function openFromLink() {
        if (location.hash!=='#messages') return;
        history.replaceState(null,'',location.pathname+location.search);
        openList();
    }
    window.addEventListener('hashchange',openFromLink);
    if (location.hash==='#messages') openFromLink();
    else refresh();
})();