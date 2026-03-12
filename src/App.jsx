import React, { useState, useRef, useEffect } from 'react';
import { Video, Mic, MonitorUp, Square, Play, Download, Settings, Link as LinkIcon, FastForward, Scissors, Loader2, Sparkles } from 'lucide-react';
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';

function App() {
  const [isRecording, setIsRecording] = useState(false);
  const [recordedBlob, setRecordedBlob] = useState(null);
  const [videoUrl, setVideoUrl] = useState('');
  const [playbackRate, setPlaybackRate] = useState(1);
  const [ffmpegLoaded, setFfmpegLoaded] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [trimStart, setTrimStart] = useState("");
  const [trimEnd, setTrimEnd] = useState("");
  const [trimMode, setTrimMode] = useState("keep");
  const [videoDuration, setVideoDuration] = useState(0);
  const [recordingStartTime, setRecordingStartTime] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const timelineRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);
  const mediaRecorderRef = useRef(null);
  const videoPreviewRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const ffmpegRef = useRef(new FFmpeg());

  const loadFfmpeg = async () => {
    try {
      const baseURL = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm';
      const ffmpeg = ffmpegRef.current;
      ffmpeg.on('log', ({ message }) => {
        console.log("FFmpeg:", message);
      });
      await ffmpeg.load({
        coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
        wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
        workerURL: await toBlobURL(`${baseURL}/ffmpeg-core.worker.js`, 'text/javascript'),
      });
      setFfmpegLoaded(true);
    } catch (e) {
      console.error("FFmpeg load error:", e);
    }
  };

  useEffect(() => {
    loadFfmpeg();
  }, []);

  useEffect(() => {
    if (videoPreviewRef.current) {
      videoPreviewRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  useEffect(() => {
    const video = videoPreviewRef.current;
    if (!video) return;

    const handleTimeUpdate = () => {
      setCurrentTime(video.currentTime);
    };

    const handleLoadedMetadata = () => {
      // If duration is available from metadata, use it (fallback)
      if (video.duration && video.duration !== Infinity) {
         // setVideoDuration(video.duration);
      }
    };

    video.addEventListener('timeupdate', handleTimeUpdate);
    video.addEventListener('loadedmetadata', handleLoadedMetadata);

    return () => {
      video.removeEventListener('timeupdate', handleTimeUpdate);
      video.removeEventListener('loadedmetadata', handleLoadedMetadata);
    };
  }, [videoUrl]);

  const startRecording = async () => {
    try {
      // Prompt for both Screen + System Audio AND Microphone
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true
      });

      const voiceStream = await navigator.mediaDevices.getUserMedia({
        audio: true
      });

      // Mix the audio tracks
      const audioContext = new AudioContext();
      const dest = audioContext.createMediaStreamDestination();

      if (displayStream.getAudioTracks().length > 0) {
        const displaySource = audioContext.createMediaStreamSource(displayStream);
        displaySource.connect(dest);
      }

      const voiceSource = audioContext.createMediaStreamSource(voiceStream);
      voiceSource.connect(dest);

      // Combine video and mixed audio
      const tracks = [
        ...displayStream.getVideoTracks(),
        ...dest.stream.getAudioTracks()
      ];

      const combinedStream = new MediaStream(tracks);
      streamRef.current = combinedStream;

      // Handle stream end (user clicks "Stop sharing" via browser UI)
      displayStream.getVideoTracks()[0].onended = () => {
        stopRecording();
      };

      // Ensure live preview if needed (we'll just use it for recording for now)
      if (videoPreviewRef.current) {
        videoPreviewRef.current.srcObject = combinedStream;
        videoPreviewRef.current.play();
        videoPreviewRef.current.muted = true; // Mute live preview to avoid feedback loop
      }

      const recorder = new MediaRecorder(combinedStream, { mimeType: 'video/webm; codecs=vp9' });
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      const startTime = Date.now();
      setRecordingStartTime(startTime);

      recorder.onstop = () => {
        const durationSec = (Date.now() - startTime) / 1000;
        setVideoDuration(durationSec);
        setTrimStart(0);
        setTrimEnd(durationSec);

        const blob = new Blob(chunksRef.current, { type: 'video/webm' });
        setRecordedBlob(blob);
        const url = URL.createObjectURL(blob);
        setVideoUrl(url);
        
        if (videoPreviewRef.current) {
          videoPreviewRef.current.srcObject = null;
          videoPreviewRef.current.src = url;
          videoPreviewRef.current.muted = false; // Unmute for playback
        }
      };

      recorder.start();
      setIsRecording(true);
      setRecordedBlob(null);
      setVideoUrl('');

    } catch (err) {
      console.error("Error accessing media devices.", err);
      alert("画面またはマイクの共有がキャンセルされたか、許可されませんでした。");
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
      mediaRecorderRef.current.stop();
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    setIsRecording(false);
  };

  const downloadVideo = () => {
    if (!videoUrl) return;
    const a = document.createElement('a');
    document.body.appendChild(a);
    a.style = 'display: none';
    a.href = videoUrl;
    a.download = `loom-clone-recording-${new Date().getTime()}.webm`;
    a.click();
    window.URL.revokeObjectURL(videoUrl);
  };

  const mockShare = () => {
    alert("URLでの共有機能（モック）: " + "https://loom-clone.example.com/share/" + new Date().getTime());
  };

  const handleTrim = async () => {
    if (!ffmpegLoaded || !recordedBlob) return;
    if (!trimStart && !trimEnd) return;

    setIsProcessing(true);
    try {
      const ffmpeg = ffmpegRef.current;
      const inputName = 'input.webm';
      const outputName = 'output.webm';

      await ffmpeg.writeFile(inputName, await fetchFile(recordedBlob));

      if (trimMode === "keep") {
        let command = [];
        if (trimStart) {
          command.push('-ss', String(trimStart));
        }
        command.push('-i', inputName);
        if (trimEnd) {
          command.push('-to', String(trimEnd));
        }
        command.push('-c', 'copy');
        command.push(outputName);

        await ffmpeg.exec(command);
      } else {
        // remove mode (cut out the middle)
        let hasPart1 = false;
        let hasPart2 = false;
        
        if (trimStart && parseFloat(trimStart) > 0) {
          await ffmpeg.exec(['-i', inputName, '-to', String(trimStart), '-c', 'copy', 'part1.webm']);
          hasPart1 = true;
        }
        if (trimEnd) {
          await ffmpeg.exec(['-ss', String(trimEnd), '-i', inputName, '-c', 'copy', 'part2.webm']);
          hasPart2 = true;
        }
        
        if (hasPart1 && hasPart2) {
          await ffmpeg.writeFile('concat.txt', "file 'part1.webm'\nfile 'part2.webm'\n");
          await ffmpeg.exec(['-f', 'concat', '-safe', '0', '-i', 'concat.txt', '-c', 'copy', outputName]);
        } else if (hasPart1) {
          await ffmpeg.exec(['-i', 'part1.webm', '-c', 'copy', outputName]);
        } else if (hasPart2) {
          await ffmpeg.exec(['-i', 'part2.webm', '-c', 'copy', outputName]);
        } else {
          await ffmpeg.exec(['-i', inputName, '-c', 'copy', outputName]);
        }
      }

      const data = await ffmpeg.readFile(outputName);
      const trimmedBlob = new Blob([data.buffer], { type: 'video/webm' });
      setRecordedBlob(trimmedBlob);
      
      if (videoUrl) {
        URL.revokeObjectURL(videoUrl);
      }
      
      const newUrl = URL.createObjectURL(trimmedBlob);
      setVideoUrl(newUrl);

      // Calculate new duration roughly
      let newDuration = videoDuration;
      if (trimMode === "keep") {
        newDuration = (trimEnd || videoDuration) - (trimStart || 0);
      } else {
        newDuration = videoDuration - ((trimEnd || videoDuration) - (trimStart || 0));
      }
      setVideoDuration(newDuration);
      
      // Update new selection boundaries
      setTrimStart(0);
      setTrimEnd(newDuration);
      alert("カット編集が完了しました！切り取られた新しい動画がプレビューに反映されました。続けてさらにカットすることも可能です！");
    } catch (e) {
      console.error("Trim errors:", e);
      alert("カット編集に失敗しました。");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleTimelineInteraction = (e) => {
    if (!timelineRef.current || videoDuration === 0) return;
    
    const rect = timelineRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
    const percentage = x / rect.width;
    const time = percentage * videoDuration;

    if (e.type === 'mousedown') {
      setIsDragging(true);
      setTrimStart(time);
      setTrimEnd(time); // Will be updated on mousemove
      if (videoPreviewRef.current) {
        videoPreviewRef.current.currentTime = time;
      }
    } else if (e.type === 'mousemove' && isDragging) {
      // Update the end of the selection while dragging
      setTrimEnd(time);
      if (videoPreviewRef.current) {
        videoPreviewRef.current.currentTime = time;
      }
    } else if (e.type === 'mouseup' || e.type === 'mouseleave') {
      if (isDragging) {
        setIsDragging(false);
        // Ensure start is always less than end
        if (trimEnd < trimStart) {
          const temp = trimStart;
          setTrimStart(trimEnd);
          setTrimEnd(temp);
        }
      }
    }
  };

  const getSelectionStyle = () => {
    if (videoDuration === 0 || trimStart === "" || trimEnd === "") return {};
    
    const startObj = Math.min(trimStart, trimEnd);
    const endObj = Math.max(trimStart, trimEnd);
    
    const left = (startObj / videoDuration) * 100;
    const width = ((endObj - startObj) / videoDuration) * 100;
    
    return {
      left: `${left}%`,
      width: `${width}%`,
      backgroundColor: trimMode === 'keep' ? 'rgba(59, 130, 246, 0.5)' : 'rgba(239, 68, 68, 0.5)',
      borderLeft: `2px solid ${trimMode === 'keep' ? 'var(--primary-color)' : 'var(--danger-color)'}`,
      borderRight: `2px solid ${trimMode === 'keep' ? 'var(--primary-color)' : 'var(--danger-color)'}`,
    };
  };

  const getProgressStyle = () => {
    if (videoDuration === 0) return {};
    const left = (currentTime / videoDuration) * 100;
    return {
      left: `${left}%`
    };
  };

  const formatTime = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const ms = Math.floor((seconds % 1) * 10);
    return `${mins}:${secs.toString().padStart(2, '0')}.${ms}`;
  };

  return (
    <div className="app-container">
      <header className="header">
        <h1 style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
          <Sparkles className="text-primary" size={32} />
          Loomy Studio
        </h1>
        <p>Record, instantly trim, and effortlessly share your screen & voice.</p>
      </header>

      <main className="glass-panel">
        <div className="controls">
          {!isRecording ? (
            <button className="btn btn-primary" onClick={startRecording}>
              <MonitorUp size={20} />
              画面録画を開始
            </button>
          ) : (
            <button className="btn btn-danger" onClick={stopRecording}>
              <Square size={20} />
              録画を終了する
            </button>
          )}

          {videoUrl && !isRecording && (
            <>
              <button className="btn btn-primary" onClick={downloadVideo}>
                <Download size={20} />
                MP4/WebMで保存
              </button>
              <button className="btn btn-secondary" onClick={mockShare}>
                <LinkIcon size={20} />
                URLを発行して共有
              </button>
            </>
          )}
        </div>

        <div className="video-container">
          {(!isRecording && !videoUrl) && (
            <div className="placeholder-content">
              <Video size={48} opacity={0.5} />
              <p>録画を開始すると、ここにプレビューが表示されます。</p>
            </div>
          )}
          
          {isRecording && (
            <div className="recording-indicator">
              <div className="red-dot"></div>
              Recording...
            </div>
          )}

          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <video 
            ref={videoPreviewRef} 
            controls={!!videoUrl} 
            autoplay={isRecording ? "true" : undefined}
          />
        </div>

        {videoUrl && !isRecording && (
           <div className="trim-controls">
             <div className="settings-row">
              <div className="speed-control">
                <FastForward size={20} className="text-muted" />
                <span>再生速度:</span>
                <select 
                  value={playbackRate} 
                  onChange={(e) => setPlaybackRate(parseFloat(e.target.value))}
                >
                  <option value={0.5}>0.5 倍速</option>
                  <option value={1.0}>1.0 倍速 (標準)</option>
                  <option value={1.5}>1.5 倍速</option>
                  <option value={2.0}>2.0 倍速</option>
                </select>
              </div>
            </div>
            
            <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: '1rem' }}>
              <div className="speed-control" style={{ width: '100%' }}>
                <Scissors size={20} className="text-muted" />
                <span>カット範囲:</span>
                <select 
                  value={trimMode}
                  onChange={(e) => setTrimMode(e.target.value)}
                  style={{ padding: '0.4rem', borderRadius: '6px', background: 'rgba(255,255,255,0.1)', color: 'white', border: '1px solid var(--border-color)', outline: 'none', marginRight: '0.5rem' }}
                >
                  <option value="keep">選択範囲を残す</option>
                  <option value="remove">選択範囲を削除する (中抜き)</option>
                </select>
                <button 
                  className="btn btn-secondary" 
                  onClick={handleTrim} 
                  disabled={!ffmpegLoaded || isProcessing || videoDuration === 0}
                  style={{ padding: '0.4rem 1rem', fontSize: '0.9rem', marginLeft: 'auto' }}
                >
                  {isProcessing ? (
                    <><Loader2 size={16} className="spinner" /> 処理中...</>
                  ) : (
                    "カット実行"
                  )}
                </button>
                {!ffmpegLoaded && <span className="text-muted" style={{fontSize:'0.8rem'}}>エディタ準備中...</span>}
              </div>
              
              <div style={{ width: '100%', padding: '0 1rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.8rem', fontSize: '0.9rem', color: 'var(--primary-color)', fontWeight: 'bold' }}>
                  <span>{formatTime(Math.min(trimStart || 0, trimEnd || 0))}</span>
                  <span>{formatTime(Math.max(trimStart || 0, trimEnd || 0))}</span>
                </div>
                
                {/* Custom click-to-select timeline */}
                <div 
                  ref={timelineRef}
                  style={{ 
                    position: 'relative', 
                    width: '100%', 
                    height: '40px', 
                    backgroundColor: 'rgba(255, 255, 255, 0.1)',
                    borderRadius: '8px',
                    cursor: 'crosshair',
                    overflow: 'hidden',
                    border: '1px solid var(--border-color)'
                  }}
                  onMouseDown={handleTimelineInteraction}
                  onMouseMove={handleTimelineInteraction}
                  onMouseUp={handleTimelineInteraction}
                  onMouseLeave={handleTimelineInteraction}
                >
                  <div style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    ...getSelectionStyle(),
                    pointerEvents: 'none'
                  }} />
                  
                  {/* Playhead indicator */}
                  <div style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    width: '2px',
                    backgroundColor: '#fff',
                    boxShadow: '0 0 4px rgba(0,0,0,0.5)',
                    transform: 'translateX(-50%)',
                    zIndex: 10,
                    pointerEvents: 'none',
                    ...getProgressStyle()
                  }}>
                    <div style={{
                      position: 'absolute',
                      bottom: '100%',
                      left: '50%',
                      transform: 'translateX(-50%)',
                      width: '0',
                      height: '0',
                      borderLeft: '4px solid transparent',
                      borderRight: '4px solid transparent',
                      borderTop: '6px solid white'
                    }}/>
                  </div>
                </div>
                <div style={{ textAlign: 'center', marginTop: '0.5rem', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  タイムライン上をクリックしてドラッグし、範囲を選択してください
                </div>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
