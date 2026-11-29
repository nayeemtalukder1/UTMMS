import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ListChecks,
  Maximize2,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  ShieldAlert,
  UserCheck,
  UserX,
  Users,
  Video,
  VideoOff,
  Wifi,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { AgendaItem, RoomTokenResponse, User } from '../types.ts';

interface MeetingRoomViewProps {
  meetingId: string;
  currentUser: User;
  onExit: () => void;
}

interface RemotePeerState {
  userId: string;
  name: string;
  isHost: boolean;
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  stream?: MediaStream;
  speaking?: boolean;
}

interface WaitingEntry {
  userId: string;
  name: string;
}

type RoomPhase = 'prejoin' | 'waiting' | 'connected' | 'ended';

export const MeetingRoomView: React.FC<MeetingRoomViewProps> = ({
  meetingId,
  currentUser,
  onExit,
}) => {
  const [phase, setPhase] = useState<RoomPhase>('prejoin');
  const [tokenInfo, setTokenInfo] = useState<RoomTokenResponse | null>(null);
  const [agendas, setAgendas] = useState<AgendaItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Local media preferences & devices
  const [micEnabled, setMicEnabled] = useState(true);
  const [camEnabled, setCamEnabled] = useState(true);
  const [audioOnlyMode, setAudioOnlyMode] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedAudioId, setSelectedAudioId] = useState('');
  const [selectedVideoId, setSelectedVideoId] = useState('');
  const [deviceWarning, setDeviceWarning] = useState<string | null>(null);

  // Live room state
  const [remotePeers, setRemotePeers] = useState<RemotePeerState[]>([]);
  const [waitingQueue, setWaitingQueue] = useState<WaitingEntry[]>([]);
  const [sidePanel, setSidePanel] = useState<'none' | 'participants' | 'agenda'>('none');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [networkQuality, setNetworkQuality] = useState<'Good' | 'Fair' | 'Checking'>('Good');
  const [localSpeaking, setLocalSpeaking] = useState(false);
  const [roomNotice, setRoomNotice] = useState<string | null>(null);

  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const roomContainerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const remoteStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const audioContextRef = useRef<AudioContext | null>(null);

  // Fetch room token + agenda + local media preview on mount
  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      try {
        const [tok, detail] = await Promise.all([
          apiFetch<RoomTokenResponse>(`/api/meetings/${meetingId}/token`, { method: 'POST' }),
          apiFetch<{ meeting: { agendas: AgendaItem[] } }>(`/api/meetings/${meetingId}`),
        ]);
        if (cancelled) return;
        setTokenInfo(tok);
        setAgendas(detail.meeting.agendas);

        if (navigator.mediaDevices?.getUserMedia) {
          try {
            const stream = await navigator.mediaDevices.getUserMedia({
              audio: true,
              video: true,
            });
            if (cancelled) {
              stream.getTracks().forEach((t) => t.stop());
              return;
            }
            localStreamRef.current = stream;
            if (localVideoRef.current) {
              localVideoRef.current.srcObject = stream;
            }
            const devs = await navigator.mediaDevices.enumerateDevices();
            setAudioDevices(devs.filter((d) => d.kind === 'audioinput'));
            setVideoDevices(devs.filter((d) => d.kind === 'videoinput'));
          } catch {
            // Try audio-only fallback
            try {
              const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
              if (!cancelled) {
                localStreamRef.current = audioStream;
                setCamEnabled(false);
                setDeviceWarning(
                  'Camera unavailable or permission declined. Joining with microphone only.'
                );
              }
            } catch {
              if (!cancelled) {
                setMicEnabled(false);
                setCamEnabled(false);
                setDeviceWarning(
                  'No camera/microphone detected in this browser environment. You can still join in listen-only mode.'
                );
              }
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to initialize meeting room');
        }
      }
    };

    bootstrap();

    return () => {
      cancelled = true;
    };
  }, [meetingId]);

  // Attach local video element whenever phase changes
  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = screenStreamRef.current ?? localStreamRef.current;
    }
  }, [phase, camEnabled, screenSharing, audioOnlyMode]);

  // Active speaker volume detection on local stream
  useEffect(() => {
    const stream = localStreamRef.current;
    if (!stream || !micEnabled) {
      setLocalSpeaking(false);
      return;
    }
    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) return;

    let rafId = 0;
    try {
      const ctx = audioContextRef.current ?? new AudioContext();
      audioContextRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((a, b) => a + b, 0) / data.length;
        setLocalSpeaking(avg > 18);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);

      return () => {
        cancelAnimationFrame(rafId);
        src.disconnect();
      };
    } catch {
      return;
    }
  }, [micEnabled, phase]);

  // Live meeting elapsed timer
  useEffect(() => {
    if (phase !== 'connected' || !tokenInfo) return;
    const baseMs = tokenInfo.actualStartTime
      ? Date.parse(tokenInfo.actualStartTime)
      : Date.now();
    const updateTimer = () => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - baseMs) / 1000)));
    };
    updateTimer();
    const id = setInterval(updateTimer, 1000);
    return () => clearInterval(id);
  }, [phase, tokenInfo]);

  // Cleanup all streams, peer connections, and WebSocket on unmount
  const cleanupRoom = useCallback(() => {
    wsRef.current?.close();
    wsRef.current = null;
    for (const pc of pcsRef.current.values()) {
      pc.close();
    }
    pcsRef.current.clear();
    remoteStreamsRef.current.clear();
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    screenStreamRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      cleanupRoom();
    };
  }, [cleanupRoom]);

  const sendSignal = (payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  };

  const createPeerConnection = useCallback(
    (peerUserId: string, tok: RoomTokenResponse) => {
      const existing = pcsRef.current.get(peerUserId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({ iceServers: tok.iceServers });
      pcsRef.current.set(peerUserId, pc);

      // Add local tracks
      const stream = localStreamRef.current;
      if (stream) {
        for (const track of stream.getTracks()) {
          if (track.kind === 'video' && screenStreamRef.current) continue;
          pc.addTrack(track, stream);
        }
      }
      if (screenStreamRef.current) {
        const screenTrack = screenStreamRef.current.getVideoTracks()[0];
        if (screenTrack) pc.addTrack(screenTrack, screenStreamRef.current);
      }

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          sendSignal({
            type: 'webrtc:ice-candidate',
            toUserId: peerUserId,
            candidate: e.candidate,
          });
        }
      };

      pc.ontrack = (e) => {
        const incomingStream = e.streams[0] ?? new MediaStream([e.track]);
        remoteStreamsRef.current.set(peerUserId, incomingStream);
        setRemotePeers((prev) =>
          prev.map((p) => (p.userId === peerUserId ? { ...p, stream: incomingStream } : p))
        );
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          setNetworkQuality('Good');
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          setNetworkQuality('Fair');
        }
      };

      return pc;
    },
    []
  );

  // Switch camera or mic device in pre-join
  const switchDevice = async (kind: 'audio' | 'video', deviceId: string) => {
    if (kind === 'audio') setSelectedAudioId(deviceId);
    else setSelectedVideoId(deviceId);

    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        audio:
          kind === 'audio'
            ? { deviceId: { exact: deviceId } }
            : selectedAudioId
            ? { deviceId: { exact: selectedAudioId } }
            : true,
        video:
          kind === 'video'
            ? { deviceId: { exact: deviceId } }
            : selectedVideoId
            ? { deviceId: { exact: selectedVideoId } }
            : true,
      });
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      localStreamRef.current = newStream;
      if (localVideoRef.current) localVideoRef.current.srcObject = newStream;
    } catch {
      setDeviceWarning('Unable to switch selected media device.');
    }
  };

  const enterMeetingRoom = () => {
    if (!tokenInfo) return;

    // Apply initial audio/video track states
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = micEnabled;
    });
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = camEnabled && !audioOnlyMode;
    });

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws/meeting?roomToken=${encodeURIComponent(
      tokenInfo.roomToken
    )}&audio=${micEnabled ? '1' : '0'}&video=${camEnabled && !audioOnlyMode ? '1' : '0'}`;

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onmessage = async (event) => {
      const msg = JSON.parse(event.data as string) as Record<string, unknown>;

      if (msg.type === 'waiting:entered') {
        setPhase('waiting');
        return;
      }

      if (msg.type === 'waiting:admitted' || msg.type === 'room:joined') {
        setPhase('connected');
        return;
      }

      if (msg.type === 'waiting:denied') {
        setError('Host declined entry from the waiting room.');
        setPhase('ended');
        return;
      }

      if (msg.type === 'force:mute') {
        setMicEnabled(false);
        localStreamRef.current?.getAudioTracks().forEach((t) => {
          t.enabled = false;
        });
        setRoomNotice('The meeting host muted your microphone.');
        setTimeout(() => setRoomNotice(null), 4000);
        return;
      }

      if (msg.type === 'force:removed') {
        setError('You were removed from the meeting room by the host.');
        setPhase('ended');
        cleanupRoom();
        return;
      }

      if (msg.type === 'room:ended') {
        setRoomNotice('The host ended the meeting for all participants.');
        setPhase('ended');
        cleanupRoom();
        return;
      }

      if (msg.type === 'room:state') {
        const active = (msg.participants as RemotePeerState[]) ?? [];
        const waiting = (msg.waitingQueue as WaitingEntry[]) ?? [];
        setWaitingQueue(waiting);
        setRemotePeers(
          active
            .filter((p) => p.userId !== currentUser.id)
            .map((p) => ({
              ...p,
              stream: remoteStreamsRef.current.get(p.userId),
            }))
        );
        return;
      }

      if (msg.type === 'peer:joined') {
        const peer = msg.peer as RemotePeerState;
        if (peer.userId === currentUser.id) return;
        const pc = createPeerConnection(peer.userId, tokenInfo);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendSignal({
          type: 'webrtc:offer',
          toUserId: peer.userId,
          sdp: offer,
        });
        return;
      }

      if (msg.type === 'peer:left') {
        const uid = String(msg.userId ?? '');
        const pc = pcsRef.current.get(uid);
        if (pc) {
          pc.close();
          pcsRef.current.delete(uid);
        }
        remoteStreamsRef.current.delete(uid);
        setRemotePeers((prev) => prev.filter((p) => p.userId !== uid));
        return;
      }

      if (msg.type === 'webrtc:offer') {
        const fromId = String(msg.fromUserId ?? '');
        const pc = createPeerConnection(fromId, tokenInfo);
        await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendSignal({
          type: 'webrtc:answer',
          toUserId: fromId,
          sdp: answer,
        });
        return;
      }

      if (msg.type === 'webrtc:answer') {
        const fromId = String(msg.fromUserId ?? '');
        const pc = pcsRef.current.get(fromId);
        if (pc) {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
        }
        return;
      }

      if (msg.type === 'webrtc:ice-candidate') {
        const fromId = String(msg.fromUserId ?? '');
        const pc = pcsRef.current.get(fromId);
        if (pc && msg.candidate) {
          await pc.addIceCandidate(new RTCIceCandidate(msg.candidate as RTCIceCandidateInit));
        }
      }
    };

    ws.onclose = () => {
      if (phase === 'connected') {
        setRoomNotice('Connection closed.');
      }
    };
  };

  const toggleMic = () => {
    const next = !micEnabled;
    setMicEnabled(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    sendSignal({
      type: 'media:state',
      audioEnabled: next,
      videoEnabled: camEnabled && !audioOnlyMode,
      screenSharing,
    });
  };

  const toggleCam = () => {
    const next = !camEnabled;
    setCamEnabled(next);
    if (next && audioOnlyMode) setAudioOnlyMode(false);
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
    sendSignal({
      type: 'media:state',
      audioEnabled: micEnabled,
      videoEnabled: next,
      screenSharing,
    });
  };

  const toggleAudioOnly = () => {
    const next = !audioOnlyMode;
    setAudioOnlyMode(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !next && camEnabled;
    });
    sendSignal({
      type: 'media:state',
      audioEnabled: micEnabled,
      videoEnabled: !next && camEnabled,
      screenSharing,
    });
  };

  const toggleScreenShare = async () => {
    if (!tokenInfo?.allowParticipantScreenShare && !tokenInfo?.isHost) {
      setRoomNotice('Screen sharing is restricted to the host for this meeting.');
      return;
    }

    if (screenSharing) {
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      setScreenSharing(false);
      const camTrack = localStreamRef.current?.getVideoTracks()[0];
      for (const pc of pcsRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender && camTrack) await sender.replaceTrack(camTrack);
      }
      if (localVideoRef.current) localVideoRef.current.srcObject = localStreamRef.current;
      sendSignal({
        type: 'media:state',
        audioEnabled: micEnabled,
        videoEnabled: camEnabled && !audioOnlyMode,
        screenSharing: false,
      });
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const screenTrack = displayStream.getVideoTracks()[0];
      screenStreamRef.current = displayStream;
      setScreenSharing(true);

      for (const pc of pcsRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          await sender.replaceTrack(screenTrack);
        } else {
          pc.addTrack(screenTrack, displayStream);
        }
      }
      if (localVideoRef.current) localVideoRef.current.srcObject = displayStream;

      screenTrack.onended = () => {
        toggleScreenShare();
      };

      sendSignal({
        type: 'media:state',
        audioEnabled: micEnabled,
        videoEnabled: true,
        screenSharing: true,
      });
    } catch {
      setRoomNotice('Screen sharing was cancelled or is unsupported on this device.');
    }
  };

  const leaveCall = () => {
    cleanupRoom();
    onExit();
  };

  const endMeetingForAll = () => {
    sendSignal({ type: 'room:end' });
    setTimeout(() => {
      cleanupRoom();
      onExit();
    }, 300);
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      roomContainerRef.current?.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  const formatTimer = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const p = (n: number) => (n < 10 ? `0${n}` : `${n}`);
    return h > 0 ? `${p(h)}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
  };

  if (error || phase === 'ended') {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-lg font-semibold">
            {phase === 'ended' ? 'Meeting Session Closed' : 'Unable to Enter Room'}
          </h2>
          <p className="text-sm text-slate-300">
            {error ?? roomNotice ?? 'Your meeting session has ended and attendance logs have been updated.'}
          </p>
          <button
            type="button"
            onClick={leaveCall}
            className="w-full px-4 py-2.5 text-sm font-medium bg-blue-700 hover:bg-blue-600 rounded-lg"
          >
            Return to UTMMS Workspace
          </button>
        </div>
      </div>
    );
  }

  // PRE-JOIN DEVICE CHECK LOBBY
  if (phase === 'prejoin') {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">
        <div className="max-w-4xl w-full bg-slate-900 border border-slate-800 rounded-xl overflow-hidden grid md:grid-cols-12">
          <div className="md:col-span-7 p-6 bg-slate-950 flex flex-col justify-between gap-4">
            <div className="relative aspect-video bg-slate-900 border border-slate-800 rounded-lg overflow-hidden flex items-center justify-center">
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className={`w-full h-full object-cover ${
                  !camEnabled || audioOnlyMode ? 'hidden' : ''
                }`}
              />
              {(!camEnabled || audioOnlyMode) && (
                <div className="text-center space-y-2 p-6">
                  <div className="w-16 h-16 rounded-full bg-slate-800 mx-auto flex items-center justify-center text-lg font-semibold">
                    {currentUser.name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="text-xs text-slate-400">
                    {audioOnlyMode ? 'Audio-only mode active' : 'Camera turned off'}
                  </div>
                </div>
              )}
              <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded bg-slate-950/80 text-xs text-slate-200">
                {currentUser.name}
              </div>
            </div>

            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={toggleMic}
                className={`flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border transition-colors ${
                  micEnabled
                    ? 'bg-slate-800 border-slate-700 text-white hover:bg-slate-700'
                    : 'bg-red-600 border-red-500 text-white'
                }`}
              >
                {micEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                <span>{micEnabled ? 'Mic On' : 'Mic Muted'}</span>
              </button>
              <button
                type="button"
                onClick={toggleCam}
                className={`flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border transition-colors ${
                  camEnabled && !audioOnlyMode
                    ? 'bg-slate-800 border-slate-700 text-white hover:bg-slate-700'
                    : 'bg-red-600 border-red-500 text-white'
                }`}
              >
                {camEnabled && !audioOnlyMode ? (
                  <Video className="w-4 h-4" />
                ) : (
                  <VideoOff className="w-4 h-4" />
                )}
                <span>{camEnabled && !audioOnlyMode ? 'Camera On' : 'Camera Off'}</span>
              </button>
            </div>
          </div>

          <div className="md:col-span-5 p-6 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div>
                <div className="text-xs text-blue-400 font-medium">
                  Pre-Join Device Verification
                </div>
                <h1 className="mt-1 text-xl font-semibold text-white">
                  {tokenInfo?.meetingTitle ?? 'Preparing Meeting Room...'}
                </h1>
                <p className="mt-1 text-xs text-slate-400">
                  {tokenInfo?.isHost
                    ? 'You are joining with Host privileges (mute, admit, end room).'
                    : tokenInfo?.waitingRoomEnabled
                    ? 'Waiting room is active; the host will admit you shortly after joining.'
                    : 'Direct entry enabled for invited faculty.'}
                </p>
              </div>

              {deviceWarning && (
                <div className="p-3 rounded-lg bg-amber-950/60 border border-amber-800 text-xs text-amber-200">
                  {deviceWarning}
                </div>
              )}

              <div className="space-y-3">
                {audioDevices.length > 0 && (
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Microphone</label>
                    <select
                      value={selectedAudioId}
                      onChange={(e) => switchDevice('audio', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
                    >
                      {audioDevices.map((d, idx) => (
                        <option key={d.deviceId || idx} value={d.deviceId}>
                          {d.label || `Microphone ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {videoDevices.length > 0 && (
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Camera</label>
                    <select
                      value={selectedVideoId}
                      onChange={(e) => switchDevice('video', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
                    >
                      {videoDevices.map((d, idx) => (
                        <option key={d.deviceId || idx} value={d.deviceId}>
                          {d.label || `Camera ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={audioOnlyMode}
                    onChange={(e) => setAudioOnlyMode(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-950"
                  />
                  <span>Low-bandwidth audio-only mode</span>
                </label>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={leaveCall}
                className="px-4 py-2.5 text-xs font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!tokenInfo}
                onClick={enterMeetingRoom}
                className="flex-1 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-600 rounded-lg disabled:opacity-50"
              >
                Enter Meeting Room
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // WAITING ROOM LOBBY
  if (phase === 'waiting') {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-xl p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-blue-950 border border-blue-800 mx-auto flex items-center justify-center">
            <Users className="w-5 h-5 text-blue-400" />
          </div>
          <h2 className="text-lg font-semibold">Waiting for Host Admission</h2>
          <p className="text-sm text-slate-400">
            You are in the waiting room for <span className="text-white">{tokenInfo?.meetingTitle}</span>.
            The host has been notified and will admit you shortly.
          </p>
          <button
            type="button"
            onClick={leaveCall}
            className="px-4 py-2 text-xs font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg"
          >
            Leave Waiting Room
          </button>
        </div>
      </div>
    );
  }

  // LIVE IN-SESSION WEBRTC ROOM
  const totalTiles = 1 + remotePeers.length;
  const gridCols =
    totalTiles === 1
      ? 'grid-cols-1 max-w-4xl mx-auto'
      : totalTiles === 2
      ? 'grid-cols-1 md:grid-cols-2'
      : totalTiles <= 4
      ? 'grid-cols-2'
      : 'grid-cols-2 lg:grid-cols-3';

  return (
    <div ref={roomContainerRef} className="h-screen bg-slate-950 text-white flex flex-col overflow-hidden">
      {/* Top Room Header */}
      <header className="h-14 px-5 border-b border-slate-800 bg-slate-900 flex items-center justify-between gap-4 shrink-0">
        <div className="min-w-0 flex items-center gap-3">
          <span className="text-sm font-semibold text-white truncate">
            {tokenInfo?.meetingTitle}
          </span>
          <span className="text-xs text-slate-400 tabular-nums whitespace-nowrap">
            {formatTimer(elapsedSeconds)}
          </span>
        </div>

        <div className="flex items-center gap-4 text-xs shrink-0">
          <div className="hidden sm:flex items-center gap-1.5 text-slate-300">
            <Wifi className="w-3.5 h-3.5 text-emerald-400" />
            <span>{networkQuality}</span>
          </div>
          {tokenInfo?.isHost && waitingQueue.length > 0 && (
            <button
              type="button"
              onClick={() => setSidePanel('participants')}
              className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white font-medium tabular-nums"
            >
              {waitingQueue.length} Waiting
            </button>
          )}
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label="Toggle full screen"
            className="p-1.5 text-slate-400 hover:text-white rounded hover:bg-slate-800"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      </header>

      {roomNotice && (
        <div className="bg-blue-950 border-b border-blue-800 px-5 py-2 text-xs text-blue-200 flex items-center justify-between">
          <span>{roomNotice}</span>
          <button type="button" onClick={() => setRoomNotice(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Viewport + Side Drawer */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 p-4 overflow-y-auto flex items-center justify-center">
          <div className={`w-full grid gap-4 ${gridCols}`}>
            {/* Local Video Tile */}
            <div
              className={`relative aspect-video bg-slate-900 rounded-xl overflow-hidden border-2 transition-colors ${
                localSpeaking ? 'border-blue-500' : 'border-slate-800'
              }`}
            >
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className={`w-full h-full object-cover ${
                  (!camEnabled || audioOnlyMode) && !screenSharing ? 'hidden' : ''
                }`}
              />
              {(!camEnabled || audioOnlyMode) && !screenSharing && (
                <div className="w-full h-full flex flex-col items-center justify-center gap-2">
                  <div className="w-16 h-16 rounded-full bg-slate-800 flex items-center justify-center text-lg font-semibold">
                    {currentUser.name.slice(0, 2).toUpperCase()}
                  </div>
                  <span className="text-xs text-slate-400">
                    {audioOnlyMode ? 'Audio Only' : 'Camera Off'}
                  </span>
                </div>
              )}
              <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded bg-slate-950/80 text-xs flex items-center gap-2">
                <span>
                  {currentUser.name} (You){screenSharing ? ' · Sharing Screen' : ''}
                </span>
                {!micEnabled && <MicOff className="w-3.5 h-3.5 text-red-400" />}
              </div>
            </div>

            {/* Remote Peer Tiles */}
            {remotePeers.map((peer) => (
              <RemoteVideoTile key={peer.userId} peer={peer} />
            ))}
          </div>
        </div>

        {/* Right Contextual Drawer (Participants & Waiting Room | Live Agenda) */}
        {sidePanel !== 'none' && (
          <aside className="w-80 border-l border-slate-800 bg-slate-900 flex flex-col shrink-0">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <span className="text-xs font-semibold text-white">
                {sidePanel === 'participants'
                  ? `Participants (${1 + remotePeers.length})`
                  : 'Meeting Agenda'}
              </span>
              <button
                type="button"
                onClick={() => setSidePanel('none')}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {sidePanel === 'participants' && (
                <>
                  {tokenInfo?.isHost && waitingQueue.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-amber-400">
                        Waiting Room ({waitingQueue.length})
                      </div>
                      <div className="space-y-2">
                        {waitingQueue.map((w) => (
                          <div
                            key={w.userId}
                            className="p-2.5 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-between gap-2"
                          >
                            <span className="text-xs text-white truncate">{w.name}</span>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  sendSignal({ type: 'waiting:admit', targetUserId: w.userId })
                                }
                                title="Admit"
                                className="p-1.5 rounded bg-emerald-700 hover:bg-emerald-600 text-white"
                              >
                                <UserCheck className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  sendSignal({ type: 'waiting:deny', targetUserId: w.userId })
                                }
                                title="Deny"
                                className="p-1.5 rounded bg-red-700 hover:bg-red-600 text-white"
                              >
                                <UserX className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-400">In Session</div>
                    <div className="p-2.5 rounded-lg bg-slate-800/60 flex items-center justify-between text-xs">
                      <span>
                        {currentUser.name} (You){tokenInfo?.isHost ? ' · Host' : ''}
                      </span>
                      {micEnabled ? (
                        <Mic className="w-3.5 h-3.5 text-slate-300" />
                      ) : (
                        <MicOff className="w-3.5 h-3.5 text-red-400" />
                      )}
                    </div>
                    {remotePeers.map((peer) => (
                      <div
                        key={peer.userId}
                        className="p-2.5 rounded-lg bg-slate-800/60 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="truncate">
                          {peer.name}
                          {peer.isHost ? ' · Host' : ''}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {peer.audioEnabled ? (
                            <Mic className="w-3.5 h-3.5 text-slate-300" />
                          ) : (
                            <MicOff className="w-3.5 h-3.5 text-red-400" />
                          )}
                          {tokenInfo?.isHost && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  sendSignal({ type: 'host:mute', targetUserId: peer.userId })
                                }
                                className="px-1.5 py-0.5 text-[11px] bg-slate-700 hover:bg-slate-600 rounded"
                              >
                                Mute
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  sendSignal({ type: 'host:remove', targetUserId: peer.userId })
                                }
                                className="px-1.5 py-0.5 text-[11px] bg-red-800 hover:bg-red-700 rounded"
                              >
                                Remove
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {sidePanel === 'agenda' && (
                <div className="space-y-3">
                  {agendas.length === 0 ? (
                    <div className="text-xs text-slate-400">No agenda items for this meeting.</div>
                  ) : (
                    agendas.map((ag) => (
                      <div
                        key={ag.id}
                        className="p-3 rounded-lg bg-slate-800/60 border border-slate-800 space-y-1"
                      >
                        <div className="text-xs font-semibold text-white">
                          {ag.sortOrder}. {ag.title}
                        </div>
                        <div className="text-[11px] text-slate-400 tabular-nums">
                          {ag.presenterName ?? 'Unassigned'} · {ag.durationMinutes} min ·{' '}
                          <span className="capitalize">{ag.status}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Control Dock */}
      <footer className="h-18 px-6 border-t border-slate-800 bg-slate-900 flex items-center justify-between gap-4 shrink-0">
        <div className="hidden md:block text-xs text-slate-400">
          WebRTC Encrypted (DTLS-SRTP) · {1 + remotePeers.length} connected
        </div>

        <div className="flex items-center gap-2.5 mx-auto md:mx-0">
          <button
            type="button"
            onClick={toggleMic}
            className={`flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium rounded-lg transition-colors ${
              micEnabled ? 'bg-slate-800 hover:bg-slate-700 text-white' : 'bg-red-600 text-white'
            }`}
          >
            {micEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
            <span className="hidden sm:inline">{micEnabled ? 'Mute' : 'Unmute'}</span>
          </button>

          <button
            type="button"
            onClick={toggleCam}
            className={`flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium rounded-lg transition-colors ${
              camEnabled && !audioOnlyMode
                ? 'bg-slate-800 hover:bg-slate-700 text-white'
                : 'bg-red-600 text-white'
            }`}
          >
            {camEnabled && !audioOnlyMode ? (
              <Video className="w-4 h-4" />
            ) : (
              <VideoOff className="w-4 h-4" />
            )}
            <span className="hidden sm:inline">
              {camEnabled && !audioOnlyMode ? 'Stop Video' : 'Start Video'}
            </span>
          </button>

          <button
            type="button"
            onClick={toggleScreenShare}
            className={`flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium rounded-lg transition-colors ${
              screenSharing
                ? 'bg-blue-700 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-white'
            }`}
          >
            <MonitorUp className="w-4 h-4" />
            <span className="hidden sm:inline">
              {screenSharing ? 'Stop Share' : 'Share Screen'}
            </span>
          </button>

          <button
            type="button"
            onClick={toggleAudioOnly}
            className={`px-3 py-2.5 text-xs font-medium rounded-lg transition-colors ${
              audioOnlyMode
                ? 'bg-amber-700 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
            }`}
          >
            Audio Only
          </button>

          <button
            type="button"
            onClick={() =>
              setSidePanel((p) => (p === 'participants' ? 'none' : 'participants'))
            }
            className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium rounded-lg transition-colors ${
              sidePanel === 'participants'
                ? 'bg-blue-700 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-white'
            }`}
          >
            <Users className="w-4 h-4" />
            <span className="tabular-nums">{1 + remotePeers.length}</span>
          </button>

          <button
            type="button"
            onClick={() => setSidePanel((p) => (p === 'agenda' ? 'none' : 'agenda'))}
            className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium rounded-lg transition-colors ${
              sidePanel === 'agenda'
                ? 'bg-blue-700 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-white'
            }`}
          >
            <ListChecks className="w-4 h-4" />
            <span className="hidden sm:inline">Agenda</span>
          </button>

          <button
            type="button"
            onClick={leaveCall}
            className="flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium bg-red-600 hover:bg-red-700 text-white rounded-lg"
          >
            <PhoneOff className="w-4 h-4" />
            <span>Leave</span>
          </button>

          {tokenInfo?.isHost && (
            <button
              type="button"
              onClick={endMeetingForAll}
              className="flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium bg-red-900 hover:bg-red-800 border border-red-700 text-white rounded-lg"
            >
              <ShieldAlert className="w-4 h-4" />
              <span className="hidden sm:inline">End for All</span>
            </button>
          )}
        </div>
      </footer>
    </div>
  );
};

const RemoteVideoTile: React.FC<{ peer: RemotePeerState }> = ({ peer }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (videoRef.current && peer.stream) {
      videoRef.current.srcObject = peer.stream;
    }
  }, [peer.stream]);

  return (
    <div className="relative aspect-video bg-slate-900 rounded-xl overflow-hidden border-2 border-slate-800">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        className={`w-full h-full object-cover ${
          !peer.videoEnabled && !peer.screenSharing ? 'hidden' : ''
        }`}
      />
      {!peer.videoEnabled && !peer.screenSharing && (
        <div className="w-full h-full flex flex-col items-center justify-center gap-2">
          <div className="w-16 h-16 rounded-full bg-slate-800 flex items-center justify-center text-lg font-semibold">
            {peer.name.slice(0, 2).toUpperCase()}
          </div>
          <span className="text-xs text-slate-400">
            {peer.audioEnabled ? 'Audio Active' : 'Muted'}
          </span>
        </div>
      )}
      <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded bg-slate-950/80 text-xs flex items-center gap-2">
        <span>
          {peer.name}
          {peer.isHost ? ' · Host' : ''}
          {peer.screenSharing ? ' · Sharing Screen' : ''}
        </span>
        {!peer.audioEnabled && <MicOff className="w-3.5 h-3.5 text-red-400" />}
      </div>
    </div>
  );
};
