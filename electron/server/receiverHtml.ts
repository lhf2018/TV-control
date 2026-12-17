export const receiverHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>电视投屏接收端</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    html, body { margin: 0; height: 100%; background: #000; color: #e8eef6; font-family: "Segoe UI", "Microsoft YaHei UI", sans-serif; }
    body { display: grid; place-items: center; }
    video { width: 100vw; height: 100vh; object-fit: contain; background: #000; display: none; }
    .panel { width: min(560px, calc(100vw - 48px)); text-align: center; }
    h1 { font-size: 40px; font-weight: 650; margin: 0 0 8px; }
    p { color: #a9b6c8; font-size: 18px; line-height: 1.5; }
    input { width: 100%; margin-top: 18px; border: 0; border-radius: 16px; background: #171d27; color: white; font-size: 40px; letter-spacing: 8px; text-align: center; padding: 18px; }
    button { margin-top: 16px; width: 100%; border: 0; border-radius: 16px; background: #5ee7df; color: #06211f; font-size: 22px; font-weight: 700; padding: 16px; }
    .status { min-height: 28px; margin-top: 14px; color: #ffd28a; }
    .hint { font-size: 14px; }
  </style>
</head>
<body>
  <video id="video" autoplay playsinline></video>
  <section class="panel" id="panel">
    <h1>电视投屏接收端</h1>
    <p>这是实时画面接收页，不是 DLNA 播放器。请输入电脑上显示的 6 位连接码。</p>
    <input id="code" inputmode="numeric" maxlength="6" placeholder="连接码" />
    <button id="join" type="button">连接</button>
    <div class="status" id="status">等待输入连接码</div>
    <p class="hint">受保护的影片可能是黑屏。本页不会绕过播放限制，也不会把画面传到外网。</p>
  </section>
  <script>
    const video = document.getElementById('video');
    const panel = document.getElementById('panel');
    const status = document.getElementById('status');
    const codeInput = document.getElementById('code');
    const join = document.getElementById('join');
    let socket = null;
    let peer = null;
    let pending = [];
    let authorized = false;

    function setStatus(text) { status.textContent = text; }

    function send(message) {
      if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    }

    function resetPeer() {
      if (peer) peer.close();
      pending = [];
      peer = new RTCPeerConnection({ iceServers: [] });
      peer.ontrack = (event) => {
        video.srcObject = event.streams[0];
        video.style.display = 'block';
        panel.style.display = 'none';
        const receiver = event.receiver;
        if (receiver && 'playoutDelayHint' in receiver) receiver.playoutDelayHint = 0;
        video.play().catch(() => setStatus('浏览器拦截了自动播放，请点击画面'));
      };
      peer.onicecandidate = (event) => {
        if (event.candidate) send({ type: 'ice', candidate: event.candidate });
      };
      peer.onconnectionstatechange = () => {
        if (!peer) return;
        if (peer.connectionState === 'connected') setStatus('已连接');
        if (peer.connectionState === 'failed') setStatus('传输失败');
      };
    }

    function preferH264(sdp) {
      const lines = sdp.split(/\\r\\n/);
      const index = lines.findIndex((line) => line.startsWith('m=video'));
      if (index < 0) return sdp;
      const wanted = new Set();
      for (const line of lines) {
        const match = /^a=rtpmap:(\\d+)\\s+H264\\//i.exec(line);
        if (match) wanted.add(match[1]);
      }
      if (!wanted.size) return sdp;
      const parts = lines[index].split(' ');
      const payload = parts.slice(3);
      lines[index] = parts.slice(0, 3).concat(payload.filter((item) => wanted.has(item)), payload.filter((item) => !wanted.has(item))).join(' ');
      return lines.join('\\r\\n');
    }

    async function acceptOffer(sdp) {
      resetPeer();
      await peer.setRemoteDescription(sdp);
      for (const candidate of pending) await peer.addIceCandidate(candidate);
      pending = [];
      const answer = await peer.createAnswer();
      answer.sdp = preferH264(answer.sdp || '');
      await peer.setLocalDescription(answer);
      send({ type: 'answer', sdp: peer.localDescription });
    }

    async function publishStats() {
      if (!peer) return;
      const stats = await peer.getStats();
      const payload = { type: 'stats' };
      stats.forEach((report) => {
        if (report.type === 'inbound-rtp' && report.kind === 'video') {
          if (typeof report.framesDecoded === 'number') payload.framesDecoded = report.framesDecoded;
          if (typeof report.bytesReceived === 'number') payload.bytesReceived = report.bytesReceived;
          if (typeof report.framesDropped === 'number') payload.framesDropped = report.framesDropped;
          if (typeof report.jitter === 'number') payload.jitter = report.jitter;
        }
      });
      send(payload);
    }

    function connect(code) {
      if (!/^\\d{6}$/.test(code)) {
        setStatus('连接码必须是 6 位数字');
        return;
      }
      if (socket) socket.close();
      socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
      socket.onopen = () => send({ type: 'hello', role: 'receiver', code });
      socket.onmessage = async (event) => {
        const message = JSON.parse(event.data);
        if (message.type === 'rejected') {
          authorized = false;
          setStatus(message.reason || '连接被拒绝');
          return;
        }
        if (message.type === 'accepted') {
          authorized = true;
          setStatus('连接码正确，等待电脑画面');
          return;
        }
        if (message.type === 'offer') {
          try { await acceptOffer(message.sdp); }
          catch (error) { setStatus('建立传输失败：' + error.message); }
          return;
        }
        if (message.type === 'ice' && message.candidate) {
          if (!peer || !peer.remoteDescription) pending.push(message.candidate);
          else await peer.addIceCandidate(message.candidate);
          return;
        }
        if (message.type === 'stop') {
          if (peer) peer.close();
          video.srcObject = null;
          video.style.display = 'none';
          panel.style.display = 'block';
          setStatus('电脑已停止投屏');
        }
      };
      socket.onclose = () => {
        if (!authorized) return;
        setStatus('信令连接已断开');
      };
    }

    join.onclick = () => connect(codeInput.value.trim());
    codeInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') connect(codeInput.value.trim());
    });
    document.body.addEventListener('click', () => { if (video.srcObject) video.play().catch(() => {}); });
    const hash = /^#c=(\\d{6})$/.exec(location.hash);
    if (hash) connect(hash[1]);
    setInterval(() => { publishStats().catch(() => {}); }, 1000);
  </script>
</body>
</html>`;
