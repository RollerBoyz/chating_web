'use client';

import { useEffect, useRef, useState } from 'react';

type Role = 'offerer' | 'answerer' | null;
type SignalMsg = { type: 'sdp' | 'ice'; sdp?: any; candidate?: any };

export default function Page() {
  const localRef = useRef<HTMLVideoElement | null>(null);
  const remoteRef = useRef<HTMLVideoElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const [status, setStatus] = useState('Click "Enable Camera & Mic" to start');
  const [role, setRole] = useState<Role>(null);
  const [messages, setMessages] = useState<string[]>([]);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [permissionGranted, setPermissionGranted] = useState(false);
  const msgInput = useRef<HTMLInputElement | null>(null);

  const WS_URL =
    typeof window !== 'undefined'
      ? process.env.NEXT_PUBLIC_WS_URL || 'ws://localhost:3001'
      : '';

  // ✅ Explicitly request camera + mic permission
  async function enableCamera() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: true,
    });

    // Attach local stream to your <video ref>
    if (localRef.current) {
      localRef.current.srcObject = stream;
    }

    setLocalStream(stream);
    setPermissionGranted(true);
    setStatus('Camera & Mic enabled — now connecting to server…');

    // connect websocket after permission
    initWebSocket();
  } catch (err) {
    console.error('Camera/Mic permission denied or not available:', err);
    setStatus('Camera/mic permission is required to use this app.');
  }
}

  function initWebSocket() {
    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;

    ws.onopen = () => setStatus('Searching for a stranger…');
    ws.onclose = () => setStatus('Signaling disconnected');
    ws.onerror = () => setStatus('Signaling error');

    ws.onmessage = async (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'matched') {
        setRole(msg.role);
        setStatus('Matched! Setting up connection…');
        await startPeer(msg.role);
        if (msg.role === 'offerer') {
          await makeOffer();
        }
      } else if (msg.type === 'signal') {
        await handleSignal(msg.payload);
      } else if (msg.type === 'partner-left') {
        setStatus('Partner left — rematching…');
        teardown(false);
      }
    };
  }

  async function startPeer(asRole: Role) {
    teardown(false);

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }],
    });
    pcRef.current = pc;

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        send({ type: 'signal', payload: { type: 'ice', candidate: e.candidate } });
      }
    };

    pc.ontrack = (e) => {
      if (remoteRef.current) remoteRef.current.srcObject = e.streams[0];
    };

    if (asRole === 'offerer') {
      const dc = pc.createDataChannel('chat');
      wireDataChannel(dc);
      dcRef.current = dc;
    } else {
      pc.ondatachannel = (ev) => {
        const dc = ev.channel;
        wireDataChannel(dc);
        dcRef.current = dc;
      };
    }

    // ✅ add tracks from previously granted stream
    if (localStream) {
      localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
    }
  }

  function wireDataChannel(dc: RTCDataChannel) {
    dc.onopen = () => setStatus('Connected!');
    dc.onmessage = (ev) => setMessages((m) => [...m, `Stranger: ${ev.data}`]);
    dc.onclose = () => setStatus('Data channel closed');
  }

  async function makeOffer() {
    const pc = pcRef.current!;
    if (!pc) return;
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    send({ type: 'signal', payload: { type: 'sdp', sdp: offer } });
  }

  async function handleSignal(payload: SignalMsg) {
    const pc = pcRef.current!;
    if (!pc) return;

    if (payload.type === 'sdp' && payload.sdp) {
      const desc = new RTCSessionDescription(payload.sdp);
      if (desc.type === 'offer') {
        await pc.setRemoteDescription(desc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        send({ type: 'signal', payload: { type: 'sdp', sdp: answer } });
      } else if (desc.type === 'answer') {
        await pc.setRemoteDescription(desc);
      }
    } else if (payload.type === 'ice' && payload.candidate) {
      try {
        await pc.addIceCandidate(payload.candidate);
      } catch {
        // ignore ICE race
      }
    }
  }

  function send(obj: any) {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
  }

  function sendMessage() {
    const text = msgInput.current?.value?.trim() || '';
    if (!text) return;
    dcRef.current?.send(text);
    setMessages((m) => [...m, `You: ${text}`]);
    if (msgInput.current) msgInput.current.value = '';
  }

  async function next() {
    send({ type: 'next' });
    setStatus('Skipping… finding new partner…');
    teardown(true);
  }

  function teardown(keepLocalStream = false) {
    dcRef.current?.close();
    dcRef.current = null;

    const pc = pcRef.current;
    if (pc) {
      pc.getSenders().forEach((s) => s.track && s.track.stop());
      pc.close();
      pcRef.current = null;
    }

    if (!keepLocalStream && localRef.current?.srcObject) {
      (localRef.current.srcObject as MediaStream)
        .getTracks()
        .forEach((t) => t.stop());
      localRef.current.srcObject = null;
    }

    if (remoteRef.current) remoteRef.current.srcObject = null;
    setMessages([]);
    setRole(null);
  }

  return (
    <div style={{ maxWidth: 1000, margin: '20px auto', padding: 12, fontFamily: 'system-ui, sans-serif' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <div>
          <strong>Next WebRTC /*!-- Omegle-like -- demo */</strong>
          <div style={{ color: '#666', fontSize: 13 }}>{status}</div>
        </div>
        {permissionGranted && (
          <button onClick={next} style={{ padding: '8px 12px', borderRadius: 8, cursor: 'pointer' }}>
            Next
          </button>
        )}
      </div>

      {/* Permission Step */}
      {!permissionGranted && (
        <div style={{ marginBottom: 20 }}>
          <button onClick={enableCamera} style={{ padding: '10px 14px', borderRadius: 8, cursor: 'pointer' }}>
            🎥 Enable Camera & Mic
          </button>
        </div>
      )}

      <div style={{ display: 'flex', gap: 12 }}>
        <div style={{ flex: 1 }}>
          <div style={{ marginBottom: 6 }}>You</div>
          <video ref={localRef} autoPlay playsInline muted style={{ width: '100%', borderRadius: 12, background: '#000' }} />
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ marginBottom: 6 }}>Stranger</div>
          <video ref={remoteRef} autoPlay playsInline style={{ width: '100%', borderRadius: 12, background: '#000' }} />
        </div>
      </div>

      <div style={{ marginTop: 12, padding: 10, borderRadius: 10, border: '1px solid #ddd' }}>
        <div style={{ maxHeight: 220, overflowY: 'auto', marginBottom: 8 }}>
          {messages.map((m, i) => (
            <div key={i} style={{ padding: 6 }}>{m}</div>
          ))}
        </div>
        {permissionGranted && (
          <div style={{ display: 'flex', gap: 8 }}>
            <input ref={msgInput} type="text" placeholder="Type message and press Send"
              style={{ flex: 1, padding: 8 }} onKeyDown={(e) => e.key === 'Enter' && sendMessage()} />
            <button onClick={sendMessage} style={{ padding: '8px 12px' }}>Send</button>
          </div>
        )}
      </div>
    </div>
  );
}
