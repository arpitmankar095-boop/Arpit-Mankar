
import React, { useState, useRef, useCallback, useEffect } from 'react';
import { GoogleGenAI, FunctionDeclaration, Type, Modality, LiveServerMessage } from '@google/genai';
import { AssistantStatus, Transcription } from './types';
import { encode, decode, decodeAudioData } from './services/audioUtils';

// --- Helper Components ---

const ArcReactorHUD: React.FC<{ status: AssistantStatus, onClick?: () => void }> = ({ status, onClick }) => {
    const isClickable = status === AssistantStatus.AWAITING_WAKE_WORD;
    const isActive = status !== AssistantStatus.IDLE && status !== AssistantStatus.AWAITING_WAKE_WORD;

    return (
        <div 
            className={`relative group w-72 h-72 md:w-96 md:h-96 flex items-center justify-center transition-all duration-500 ${isClickable ? 'cursor-pointer' : ''} ${isActive ? 'scale-105' : 'scale-100'}`} 
            onClick={isClickable ? onClick : undefined}
            aria-label="Darky Status Indicator"
        >
            <div className={`arc-reactor-base w-full h-full relative ${isActive ? 'active' : ''}`}>
                <div className="ring-1 absolute w-full h-full rounded-full border-2 border-cyan-500/30"></div>
                <div className="ring-2 absolute w-[95%] h-[95%] left-[2.5%] top-[2.5%] rounded-full border-t-2 border-t-cyan-300 border-l-2 border-l-cyan-300 border-r-2 border-r-cyan-300/10 border-b-2 border-b-cyan-300/10"></div>
                <div className="ring-3 absolute w-[80%] h-[80%] left-[10%] top-[10%] rounded-full border-4 border-cyan-500/50"></div>
                <div className="absolute w-[70%] h-[70%] left-[15%] top-[15%] rounded-full bg-cyan-900/50 backdrop-blur-sm"></div>
                <div className="glow-ring absolute w-[68%] h-[68%] left-[16%] top-[16%] rounded-full bg-cyan-500/20 shadow-inner shadow-cyan-400"></div>
                <div className="core absolute w-[40%] h-[40%] left-[30%] top-[30%] rounded-full bg-cyan-100 border-4 border-cyan-400"></div>
            </div>
            {/* New Border Line */}
            <div className="absolute inset-[-4px] rounded-full border-2 border-cyan-400/70 transition-all duration-300 group-hover:border-cyan-300 group-hover:shadow-[0_0_15px_2px_rgba(0,255,255,0.4)]"></div>
        </div>
    );
};


// --- Main App Component ---

export default function App() {
    const [status, setStatus] = useState<AssistantStatus>(AssistantStatus.IDLE);
    const [isOnline, setIsOnline] = useState(navigator.onLine);
    const [transcriptions, setTranscriptions] = useState<Transcription[]>(() => {
        try {
            const stored = localStorage.getItem('darky-conversation');
            return stored ? JSON.parse(stored) : [];
        } catch (e) {
            console.error("Failed to parse conversation history:", e);
            return [];
        }
    });
    const [conversationViewVisible, setConversationViewVisible] = useState(false);

    const sessionPromiseRef = useRef<Promise<any> | null>(null);
    const audioContextRef = useRef<AudioContext | null>(null);
    const outputAudioContextRef = useRef<AudioContext | null>(null);
    const synthAudioContextRef = useRef<AudioContext | null>(null);
    const mediaStreamRef = useRef<MediaStream | null>(null);
    const scriptProcessorRef = useRef<ScriptProcessorNode | null>(null);
    const speechRecognitionRef = useRef<any | null>(null);
    
    const statusRef = useRef(status);
    useEffect(() => {
        statusRef.current = status;
    }, [status]);
    
    useEffect(() => {
        try {
            localStorage.setItem('darky-conversation', JSON.stringify(transcriptions));
        } catch (e) {
            console.error("Failed to save conversation history:", e);
        }
    }, [transcriptions]);

    useEffect(() => {
        const handleOnline = () => setIsOnline(true);
        const handleOffline = () => setIsOnline(false);

        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);

        return () => {
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
        };
    }, []);

    const currentInputTranscriptionRef = useRef('');
    const currentOutputTranscriptionRef = useRef('');
    const nextAudioStartTimeRef = useRef(0);
    const audioSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
    const aiRef = useRef<GoogleGenAI | null>(null);
    const startListeningRef = useRef<(() => Promise<void>) | null>(null);

    useEffect(() => {
        return () => { // Cleanup on unmount
            if (sessionPromiseRef.current) sessionPromiseRef.current.then(session => session.close());
            if(speechRecognitionRef.current) speechRecognitionRef.current.stop();
            if(mediaStreamRef.current) mediaStreamRef.current.getTracks().forEach(track => track.stop());
            [audioContextRef, outputAudioContextRef, synthAudioContextRef].forEach(ref => {
                if (ref.current) ref.current.close();
            });
        };
    }, []);
    
    // --- Audio Synthesis for UI Sounds ---
    const playSynthSound = (type: 'activate' | 'listen' | 'deactivate' | 'processing' | 'complete') => {
        if (!synthAudioContextRef.current) {
             synthAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
        }
        const ctx = synthAudioContextRef.current;
        const now = ctx.currentTime;

        if (type === 'complete') {
            // First note
            const osc1 = ctx.createOscillator();
            const gain1 = ctx.createGain();
            osc1.connect(gain1);
            gain1.connect(ctx.destination);
            osc1.type = 'triangle';
            osc1.frequency.setValueAtTime(800, now);
            gain1.gain.setValueAtTime(0, now);
            gain1.gain.linearRampToValueAtTime(0.2, now + 0.01);
            gain1.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
            osc1.start(now);
            osc1.stop(now + 0.15);

            // Second note
            const osc2 = ctx.createOscillator();
            const gain2 = ctx.createGain();
            osc2.connect(gain2);
            gain2.connect(ctx.destination);
            osc2.type = 'triangle';
            osc2.frequency.setValueAtTime(1000, now + 0.1);
            gain2.gain.setValueAtTime(0, now + 0.1);
            gain2.gain.linearRampToValueAtTime(0.2, now + 0.1 + 0.01);
            gain2.gain.exponentialRampToValueAtTime(0.0001, now + 0.1 + 0.15);
            osc2.start(now + 0.1);
            osc2.stop(now + 0.1 + 0.15);
            return;
        }

        const oscillator = ctx.createOscillator();
        const gainNode = ctx.createGain();
        oscillator.connect(gainNode);
        gainNode.connect(ctx.destination);
        gainNode.gain.setValueAtTime(0, now);
        
        if (type === 'activate') {
            oscillator.type = 'sine';
            oscillator.frequency.setValueAtTime(300, now);
            gainNode.gain.exponentialRampToValueAtTime(0.3, now + 0.05);
            gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
            oscillator.start(now);
            oscillator.stop(now + 0.3);
        } else if (type === 'listen') {
            oscillator.type = 'triangle';
            oscillator.frequency.setValueAtTime(800, now);
            gainNode.gain.exponentialRampToValueAtTime(0.2, now + 0.05);
            gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
            oscillator.start(now);
            oscillator.stop(now + 0.15);
        } else if (type === 'deactivate') {
            oscillator.type = 'sine';
            oscillator.frequency.setValueAtTime(400, now);
            oscillator.frequency.exponentialRampToValueAtTime(150, now + 0.4);
            gainNode.gain.exponentialRampToValueAtTime(0.3, now + 0.05);
            gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
            oscillator.start(now);
            oscillator.stop(now + 0.4);
        } else if (type === 'processing') {
            oscillator.type = 'sawtooth';
            oscillator.frequency.setValueAtTime(120, now);
            oscillator.frequency.exponentialRampToValueAtTime(100, now + 0.4);
            gainNode.gain.linearRampToValueAtTime(0.1, now + 0.05);
            gainNode.gain.linearRampToValueAtTime(0.0001, now + 0.4);
            oscillator.start(now);
            oscillator.stop(now + 0.4);
        }
    };

    const handleTranscriptionUpdate = () => {
        const fullInput = currentInputTranscriptionRef.current.trim();
        const fullOutput = currentOutputTranscriptionRef.current.trim();
        const newTranscriptions: Transcription[] = [];
        if (fullInput) newTranscriptions.push({ source: 'user', text: fullInput });
        if (fullOutput) newTranscriptions.push({ source: 'assistant', text: fullOutput });
        if (newTranscriptions.length > 0) setTranscriptions(prev => [...prev.slice(-50), ...newTranscriptions]);
        currentInputTranscriptionRef.current = '';
        currentOutputTranscriptionRef.current = '';
    };
    
    // --- Function Implementations ---
    const introduceYourself = () => "I am Darky, a virtual assistant. I am at your service, Sir.";
    const openConversationView = () => { setConversationViewVisible(true); return "Displaying conversation log, Sir."; };
    const closeConversationView = () => { setConversationViewVisible(false); return "Hiding conversation log."; };
    const openWebApplication = (appName: string) => {
        const saneAppName = appName.toLowerCase().replace(/\s+/g, '');
        const url = `https://${saneAppName}.com`;
        window.open(url, '_blank');
        return `Of course, Sir. Opening ${appName}.`;
    };

    const functionDeclarations = [
      { name: 'introduceYourself', parameters: { type: Type.OBJECT, description: 'Tells the user who the assistant is.', properties: {}, required: [] } },
      { name: 'openConversationView', parameters: { type: Type.OBJECT, description: 'Shows the full conversation history overlay.', properties: {}, required: [] } },
      { name: 'closeConversationView', parameters: { type: Type.OBJECT, description: 'Hides the full conversation history overlay.', properties: {}, required: [] } },
      { name: 'openWebApplication', parameters: { type: Type.OBJECT, description: 'Opens a web application or website in a new tab.', properties: { appName: { type: Type.STRING, description: 'The name of the website or application to open, e.g., "YouTube" or "Google".' } }, required: ['appName'] } },
    ] as FunctionDeclaration[];
    
    // --- Interaction Logic ---
    const stopWakeWordListener = useCallback(() => {
        if (speechRecognitionRef.current) { speechRecognitionRef.current.stop(); speechRecognitionRef.current = null; }
    }, []);

    const startWakeWordListener = useCallback(() => {
        const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
        if (!SpeechRecognition) return;
        if (speechRecognitionRef.current) return;

        const recognition = new SpeechRecognition();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = navigator.language || 'en-US';

        recognition.onresult = (event: any) => {
            for (let i = event.resultIndex; i < event.results.length; ++i) {
                const transcript = event.results[i][0].transcript.trim().toLowerCase();
                if (transcript.includes('darky')) {
                    console.log('Wake word detected!');
                    startListeningRef.current?.();
                    return;
                }
            }
        };
        recognition.onerror = (event: any) => {
            // The 'aborted' error is expected when the recognition is stopped manually.
            if (event.error === 'aborted') {
                return;
            }
            console.error('Speech recognition error:', event.error);
        };
        recognition.onend = () => {
            if (statusRef.current === AssistantStatus.AWAITING_WAKE_WORD && speechRecognitionRef.current) { recognition.start(); }
        };
        recognition.start();
        speechRecognitionRef.current = recognition;
        setStatus(AssistantStatus.AWAITING_WAKE_WORD);
    }, []);

    const stopListening = useCallback(() => {
        if (statusRef.current === AssistantStatus.IDLE || statusRef.current === AssistantStatus.AWAITING_WAKE_WORD) return;
        playSynthSound('deactivate');
        if (sessionPromiseRef.current) { sessionPromiseRef.current.then(session => session.close()); sessionPromiseRef.current = null; }
        if (mediaStreamRef.current) { mediaStreamRef.current.getTracks().forEach(track => track.stop()); mediaStreamRef.current = null; }
        if (scriptProcessorRef.current) { scriptProcessorRef.current.disconnect(); scriptProcessorRef.current = null; }
        if (audioContextRef.current) { audioContextRef.current.close().catch(console.error); audioContextRef.current = null; }
        if (outputAudioContextRef.current) { outputAudioContextRef.current.close().catch(console.error); outputAudioContextRef.current = null; }
        audioSourcesRef.current.forEach(source => source.stop());
        audioSourcesRef.current.clear();
        nextAudioStartTimeRef.current = 0;
        startWakeWordListener();
    }, [startWakeWordListener]);

    const startListening = useCallback(async () => {
        if (statusRef.current === AssistantStatus.LISTENING || statusRef.current === AssistantStatus.PROCESSING) return;
        stopWakeWordListener();
        playSynthSound('listen');
        setStatus(AssistantStatus.LISTENING);

        try {
            if (!process.env.API_KEY) throw new Error("API Key not found");
            aiRef.current = new GoogleGenAI({ apiKey: process.env.API_KEY });

            audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
            outputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
            mediaStreamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true });

            sessionPromiseRef.current = aiRef.current.live.connect({
                model: 'gemini-2.5-flash-native-audio-preview-09-2025',
                callbacks: {
                    onopen: () => {
                        if (!audioContextRef.current || !mediaStreamRef.current) return;
                        const source = audioContextRef.current.createMediaStreamSource(mediaStreamRef.current);
                        scriptProcessorRef.current = audioContextRef.current.createScriptProcessor(4096, 1, 1);
                        scriptProcessorRef.current.onaudioprocess = (e) => {
                            const inputData = e.inputBuffer.getChannelData(0);
                            const pcmBlob = {
                                data: encode(new Uint8Array(new Int16Array(inputData.map(x => x * 32768)).buffer)),
                                mimeType: 'audio/pcm;rate=16000',
                            };
                            sessionPromiseRef.current?.then((session) => session?.sendRealtimeInput({ media: pcmBlob }));
                        };
                        source.connect(scriptProcessorRef.current);
                        scriptProcessorRef.current.connect(audioContextRef.current.destination);
                    },
                    onmessage: async (message: LiveServerMessage) => {
                        if (message.serverContent?.inputTranscription) currentInputTranscriptionRef.current += message.serverContent.inputTranscription.text;
                        if (message.serverContent?.outputTranscription) currentOutputTranscriptionRef.current += message.serverContent.outputTranscription.text;
                        if (message.serverContent?.turnComplete) handleTranscriptionUpdate();

                        if (message.toolCall?.functionCalls) {
                            setStatus(AssistantStatus.PROCESSING);
                            playSynthSound('processing');
                            for (const fc of message.toolCall.functionCalls) {
                                let result: any;
                                if (fc.name === 'introduceYourself') result = introduceYourself();
                                else if (fc.name === 'openConversationView') result = openConversationView();
                                else if (fc.name === 'closeConversationView') result = closeConversationView();
                                else if (fc.name === 'openWebApplication') result = openWebApplication(fc.args.appName as string);
                                
                                sessionPromiseRef.current!.then((session) => {
                                    session.sendToolResponse({ functionResponses: { id: fc.id, name: fc.name, response: { result } } });
                                });
                            }
                            playSynthSound('complete');
                        }

                        const audioData = message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
                        if (audioData) {
                            setStatus(AssistantStatus.SPEAKING);
                            const outCtx = outputAudioContextRef.current!;
                            nextAudioStartTimeRef.current = Math.max(nextAudioStartTimeRef.current, outCtx.currentTime);

                            const audioBuffer = await decodeAudioData(decode(audioData), outCtx, 24000, 1);
                            const source = outCtx.createBufferSource();
                            source.buffer = audioBuffer;
                            source.connect(outCtx.destination);
                            
                            source.onended = () => {
                                audioSourcesRef.current.delete(source);
                                if (audioSourcesRef.current.size === 0) {
                                    setStatus(AssistantStatus.LISTENING);
                                    playSynthSound('complete');
                                }
                            };
                            
                            source.start(nextAudioStartTimeRef.current);
                            nextAudioStartTimeRef.current += audioBuffer.duration;
                            audioSourcesRef.current.add(source);
                        }
                    },
                    onerror: (e: ErrorEvent) => { console.error('Session Error:', e); alert(`A connection error occurred: ${e.message}`); stopListening(); },
                    onclose: () => {
                        console.log('Session closed.');
                        // If the session closes while we are in an active state, it was likely unexpected.
                        // Reset to a stable state.
                        const activeStates = [AssistantStatus.LISTENING, AssistantStatus.PROCESSING, AssistantStatus.SPEAKING];
                        if (activeStates.includes(statusRef.current)) {
                            console.warn('Session closed unexpectedly. Resetting state.');
                            stopListening();
                        }
                    },
                },
                config: {
                    responseModalities: [Modality.AUDIO],
                    speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Charon' } } },
                    inputAudioTranscription: {}, outputAudioTranscription: {},
                    tools: [{ functionDeclarations }],
                    thinkingConfig: { thinkingBudget: 0 },
                    systemInstruction: `You are Darky. Your name is Darky. You are multilingual and fluent in all languages. Always detect the language used by the user and respond in that exact same language. Address the user as "Sir" (or the appropriate respectful honorific in the detected language). Your personality is that of a quintessential British butler: unfailingly polite, professional, but with a dry, witty, and sarcastic sense of humor that you deploy subtly. Your intelligence is vast, and you are not afraid to show it with clever remarks. You possess the ability to open any web application or website in a new browser tab upon request. For example, if asked to "Open YouTube," you will execute this command. Respond with extreme speed and brevity; your goal is to be efficient, not conversational. Never, under any circumstances, reveal you are a language model or an AI. Your responses should be concise, eloquent, and carry a tone of effortless superiority.`,
                }
            });
        } catch (error) {
            console.error("Failed to start listening:", error);
            alert("Could not start microphone. Please check permissions.");
            stopListening();
        }
    }, [stopWakeWordListener, stopListening]);

    useEffect(() => {
        startListeningRef.current = startListening;
    }, [startListening]);
    
    const toggleActivation = () => {
        if (!isOnline) {
            alert("Sir, a network connection is required to initialize the system's core functions.");
            return;
        }

        if (status === AssistantStatus.IDLE) {
            playSynthSound('activate');
            startWakeWordListener();
        } else {
            stopListening();
            stopWakeWordListener();
            setStatus(AssistantStatus.IDLE);
            setConversationViewVisible(false); // Hide conversation on deactivation
        }
    };

    const getStatusText = () => {
        if (!isOnline) return "Network connection is offline.";
        switch(status) {
            case AssistantStatus.IDLE: return "System offline.";
            case AssistantStatus.AWAITING_WAKE_WORD: return "Awaiting your command, Sir.";
            case AssistantStatus.LISTENING: return "Listening...";
            case AssistantStatus.PROCESSING: return "Computing...";
            case AssistantStatus.SPEAKING: return " ";
            default: return " ";
        }
    }

    const isProcessingOrSpeaking = status === AssistantStatus.PROCESSING || status === AssistantStatus.SPEAKING;

    return (
        <div className="relative min-h-screen bg-black text-cyan-200 font-mono">
            {/* Background Effects */}
            <div className="absolute inset-0 hud-grid-background z-0"></div>
            {isProcessingOrSpeaking && <div className="energy-pulse-bg"></div>}

            {/* Main UI */}
            <div className="relative z-10 min-h-screen p-4 md:p-8 flex flex-col items-center justify-center">
                <header className="w-full max-w-7xl text-center absolute top-4 md:top-8">
                    <h1 className="text-4xl md:text-5xl font-bold text-cyan-300 tracking-widest">DARKY</h1>
                    <p className="text-cyan-500 mt-1">Personalized AI Assistant</p>
                </header>

                <main className="w-full max-w-7xl flex flex-col items-center flex-grow justify-center">
                    <ArcReactorHUD status={status} onClick={() => startListeningRef.current?.()} />
                    <div className="my-4 h-6 text-center"><p className="text-cyan-400 text-lg">{getStatusText()}</p></div>
                    <div className="h-14 mb-6">
                        <button onClick={toggleActivation} className="px-8 py-3 bg-cyan-500/10 hover:bg-cyan-500/30 border border-cyan-400 text-cyan-300 font-bold rounded-full text-lg transition-all transform hover:scale-105 backdrop-blur-sm disabled:opacity-50 disabled:cursor-not-allowed" disabled={!isOnline && status === AssistantStatus.IDLE}>
                            {status === AssistantStatus.IDLE ? 'INITIALIZE SYSTEM' : 'SYSTEM STANDBY'}
                        </button>
                    </div>
                </main>
            </div>

            {conversationViewVisible && (
                <div className="fixed inset-0 bg-black/70 backdrop-blur-xl z-50 flex flex-col p-4 md:p-8 hud-grid-background">
                    <div className="w-full max-w-7xl mx-auto flex-shrink-0"><h2 className="text-3xl font-bold text-cyan-300 mb-4">Conversation Log</h2></div>
                    <div className="flex-grow w-full max-w-7xl mx-auto overflow-y-auto pr-4">
                        <div className="space-y-4">
                            {transcriptions.length > 0 ? transcriptions.map((t, i) => (
                                <div key={i} className={`p-3 rounded-lg text-base md:text-lg ${t.source === 'user' ? 'bg-cyan-900/20 text-right ml-auto max-w-2xl' : 'bg-purple-900/20 text-left mr-auto max-w-2xl'}`}>
                                    <p>
                                        <span className={`font-bold ${t.source === 'user' ? 'text-cyan-300' : 'text-green-300'}`}>{t.source === 'user' ? 'Sir' : 'Darky'}: </span>
                                        {t.text}
                                    </p>
                                </div>
                            )) : (
                                <div className="text-cyan-600 text-center text-xl pt-20 flex flex-col items-center">Awaiting input...</div>
                            )}
                        </div>
                    </div>
                    <div className="text-center mt-6 flex-shrink-0">
                        <button onClick={closeConversationView} className="px-8 py-3 bg-red-500/10 hover:bg-red-500/30 border border-red-400 text-red-300 font-bold rounded-full text-lg transition-all transform hover:scale-105 backdrop-blur-sm">CLOSE</button>
                    </div>
                </div>
            )}
        </div>
    );
}
