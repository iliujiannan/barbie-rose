
import React, { useEffect, useRef, useState, useCallback } from 'react';
import Webcam from 'react-webcam';
import * as tf from '@tensorflow/tfjs';
import * as handpose from '@tensorflow-models/handpose';
import { HandGesture } from '../types';

interface GestureControllerProps {
  onGesture: (data: HandGesture) => void;
  isGuiVisible: boolean;
}

const GestureController: React.FC<GestureControllerProps> = ({ onGesture, isGuiVisible }) => {
  const webcamRef = useRef<Webcam>(null);
  const [model, setModel] = useState<handpose.HandPose | null>(null);
  const [loading, setLoading] = useState(true);
  const [cameraError, setCameraError] = useState(false);
  const [debugState, setDebugState] = useState<string>("-");
  const [loadingMessage, setLoadingMessage] = useState("Initializing AI Engine...");
  
  const onGestureRef = useRef(onGesture);
  useEffect(() => {
    onGestureRef.current = onGesture;
  }, [onGesture]);

  const lastDetectionTime = useRef(0);
  
  // STABILIZATION
  const gestureHistory = useRef<string[]>([]); 
  const posHistory = useRef<{x:number, y:number}[]>([]); 
  const missedFrames = useRef(0);

  // Load Model
  useEffect(() => {
    let isMounted = true;
    
    const loadModel = async () => {
      try {
        setLoadingMessage("Connecting to GPU...");
        await (tf as any).ready();
        
        if (isMounted) setLoadingMessage("Downloading AI Model (CDN)...");
        
        const net = await handpose.load();
        
        if (isMounted) {
          setModel(net);
          setLoading(false);
        }
      } catch (err) {
        console.error("Failed to load handpose model:", err);
        if (isMounted) {
            setLoadingMessage("AI Model Error (Check Network)");
        }
      }
    };

    const timeoutId = setTimeout(() => {
        if (loading && isMounted) {
            setLoadingMessage("Still Downloading (Large File)...");
        }
    }, 8000);

    loadModel();

    return () => {
        isMounted = false;
        clearTimeout(timeoutId);
    };
  }, []);

  // Loop
  const runDetection = useCallback(async () => {
    if (model && webcamRef.current && webcamRef.current.video && webcamRef.current.video.readyState === 4) {
      
      const now = Date.now();
      // Throttle detection to ~12 FPS
      if (now - lastDetectionTime.current < 80) {
        requestAnimationFrame(runDetection);
        return;
      }
      lastDetectionTime.current = now;

      const video = webcamRef.current.video;
      
      if (video.videoWidth === 0 || video.videoHeight === 0) {
          requestAnimationFrame(runDetection);
          return;
      }

      try {
        const predictions = await model.estimateHands(video);

        if (predictions.length > 0) {
          missedFrames.current = 0;
          
          const hand = predictions[0];
          const landmarks = hand.landmarks;
          const wrist = landmarks[0];

          // --- 1. Position Calculation ---
          const rawX = -1 * ((wrist[0] / video.videoWidth) * 2 - 1); 
          const rawY = -1 * ((wrist[1] / video.videoHeight) * 2 - 1);
          
          posHistory.current.push({x: rawX, y: rawY});
          if (posHistory.current.length > 6) posHistory.current.shift(); 

          const avgPos = posHistory.current.reduce((acc, curr) => ({ x: acc.x + curr.x, y: acc.y + curr.y }), {x:0, y:0});
          const count = posHistory.current.length;
          const x = avgPos.x / count;
          const y = avgPos.y / count;

          // --- 2. Advanced Gesture Detection ---
          
          const getDist = (i1: number, i2: number) => {
             const p1 = landmarks[i1];
             const p2 = landmarks[i2];
             return Math.sqrt(Math.pow(p1[0] - p2[0], 2) + Math.pow(p1[1] - p2[1], 2) + Math.pow(p1[2] - p2[2], 2)); 
          };

          // Finger Tips: Thumb=4, Index=8, Middle=12, Ring=16, Pinky=20
          // Finger Bases (MCP): Thumb=2, Index=5, Middle=9, Ring=13, Pinky=17
          // Wrist: 0

          // Check if fingers are curled (Tip closer to wrist than Base is)
          // Using a multiplier because extended fingers are much further.
          const isCurled = (tipIdx: number, baseIdx: number, threshold = 1.1) => {
              const dTip = getDist(tipIdx, 0);
              const dBase = getDist(baseIdx, 0);
              return dTip < dBase * threshold;
          };

          const indexCurled = isCurled(8, 5);
          const middleCurled = isCurled(12, 9);
          const ringCurled = isCurled(16, 13);
          const pinkyCurled = isCurled(20, 17);
          
          // Count non-thumb curled fingers
          const curledCount = (indexCurled?1:0) + (middleCurled?1:0) + (ringCurled?1:0) + (pinkyCurled?1:0);

          // Pinch Detection (Thumb tip close to Index tip OR Middle tip)
          // We normalize by the hand size (Wrist to Middle Base) to be scale invariant
          const handSize = getDist(0, 9); 
          const pinchThreshold = handSize * 0.5; // If tips are within half a palm length
          
          const distThumbIndex = getDist(4, 8);
          const distThumbMiddle = getDist(4, 12);
          
          const isPinch = (distThumbIndex < pinchThreshold) || (distThumbMiddle < pinchThreshold);

          // Classification Logic
          let currentGesture: 'OPEN' | 'CLOSED' | 'GRAB' | 'NONE' = 'NONE';

          if (curledCount >= 3) {
              // 3 or 4 fingers curled -> Likely Fist/Closed
              // Even if thumb is out, if the rest are balled, we treat as Closed/Form.
              currentGesture = 'CLOSED';
          } else if (curledCount === 0) {
              // 0 fingers curled -> Open
              currentGesture = 'OPEN';
          } else {
              // Hybrid state (1 or 2 curled, or pinch)
              // If it's a pinch and not a fist -> GRAB
              if (isPinch) {
                  currentGesture = 'GRAB';
              } else {
                  // Fallback for "Grab" if the user doesn't pinch tight but holds 3 fingers?
                  // User said "Thumb, Index, Middle three fingers grab".
                  // This implies Ring/Pinky curled, Index/Middle extended or grouped.
                  // If Ring/Pinky curled (curledCount >= 2) and !indexCurled -> GRAB
                  if (ringCurled && pinkyCurled && !indexCurled) {
                      currentGesture = 'GRAB';
                  } else {
                      currentGesture = 'OPEN'; // Default to Open if ambiguous to avoid accidental closing
                  }
              }
          }

          // Debounce / Smoothing
          gestureHistory.current.push(currentGesture);
          if (gestureHistory.current.length > 4) gestureHistory.current.shift();
          
          // Determine dominant gesture in history
          const counts: Record<string, number> = { OPEN:0, CLOSED:0, GRAB:0, NONE:0 };
          gestureHistory.current.forEach(g => counts[g]++);
          
          const smoothedGesture = Object.keys(counts).reduce((a, b) => counts[a] > counts[b] ? a : b) as 'OPEN' | 'CLOSED' | 'GRAB' | 'NONE';

          setDebugState(smoothedGesture);

          if (onGestureRef.current) {
            onGestureRef.current({ 
                gesture: smoothedGesture, 
                position: { x, y }, 
                isDetected: true 
            });
          }
        } else {
          missedFrames.current++;
          if (missedFrames.current > 10) {
              setDebugState("NO HAND");
              gestureHistory.current = [];
              if (onGestureRef.current) {
                onGestureRef.current({ 
                    gesture: 'NONE', 
                    position: {x:0, y:0}, 
                    isDetected: false 
                });
              }
          }
        }
      } catch (err) {
        console.error(err);
      }
    }
    requestAnimationFrame(runDetection);
  }, [model]);

  useEffect(() => {
    if (model && !loading) {
      const timer = requestAnimationFrame(runDetection);
      return () => cancelAnimationFrame(timer);
    }
  }, [model, loading, runDetection]);

  const boxStyle = "w-28 h-36 md:w-48 md:h-36 rounded-lg border-[#d4af37]/50 bg-black/90 border overflow-hidden shadow-[0_0_20px_rgba(212,175,55,0.2)]";

  return (
    <div 
      className={`fixed bottom-4 right-4 z-50 transition-all duration-500 ease-in-out ${
        isGuiVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-10 pointer-events-none'
      }`}
    >
      <div className={`relative ${boxStyle}`}>
          
          {cameraError ? (
             <div className="flex flex-col items-center justify-center h-full text-[#d4af37] p-2 text-center gap-2">
                <span className="text-xl">📷</span>
                <span className="text-[10px] font-luxury uppercase tracking-widest">Camera Unavailable</span>
                <span className="text-[9px] text-white/50">Use mouse instead</span>
             </div>
          ) : (
            <>
                <Webcam
                    ref={webcamRef}
                    mirrored={true}
                    videoConstraints={{ facingMode: "user" }}
                    className={`w-full h-full object-cover transition-opacity duration-500 ${loading ? 'opacity-20' : 'opacity-80'}`}
                    onUserMediaError={() => setCameraError(true)}
                />
                {!loading && <div className="absolute inset-0 bg-gradient-to-b from-transparent via-[#d4af37]/10 to-transparent animate-scan pointer-events-none" />}
            </>
          )}
          
          {loading && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-[#d4af37] gap-2 p-4 bg-black/80 backdrop-blur-sm">
                  <div className="w-5 h-5 border-2 border-[#d4af37] border-t-transparent rounded-full animate-spin"></div>
                  <span className="text-[9px] font-luxury uppercase tracking-widest text-center animate-pulse">{loadingMessage}</span>
              </div>
          )}
          
          <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black via-black/90 to-transparent pt-6 pb-2 px-3 flex flex-col md:flex-row justify-end md:justify-between items-start md:items-end gap-0 md:gap-0">
            <span className="text-[9px] md:text-[8px] text-[#d4af37]/80 font-luxury tracking-widest uppercase mb-0.5 md:mb-0">Gesture</span>
            <span className={`text-[11px] md:text-[9px] font-mono font-bold ${debugState === "OPEN" ? "text-green-400" : debugState === "CLOSED" ? "text-red-400" : debugState === "GRAB" ? "text-blue-400" : "text-[#d4af37]"}`}>
                {debugState}
            </span>
          </div>
      </div>
      
      <style>{`
        @keyframes scan {
            0% { transform: translateY(-100%); }
            100% { transform: translateY(100%); }
        }
        .animate-scan {
            animation: scan 3s linear infinite;
        }
      `}</style>
    </div>
  );
};

export default GestureController;
