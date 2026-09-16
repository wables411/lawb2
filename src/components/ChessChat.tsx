import React, { useState, useEffect, useRef, useCallback } from 'react';
import RemichatFeed from './RemichatFeed';
import { useAccount } from 'wagmi';
import { useLocation } from 'react-router-dom';
import { database, getFirebaseDatabase } from '../firebaseApp';
import { ref, push, onValue, set, query, orderByChild, limitToLast, get } from 'firebase/database';
import { getDisplayName as getDisplayNameUtil } from '../utils/displayName';
import { ipfsToHttp } from '../utils/ipfs';
import { firebaseProfiles } from '../firebaseProfiles';
import {
  sendClawbMessage,
  listenToClawbResponses,
  listenToVisitorMessages as listenToClawbVisitorMessages,
  listenToClawbStatus,
  type ClawbChatMessage,
  type ClawbStatus,
} from '../firebaseClawb';
// Removed blocking connection test - loading data directly with timeout
import './ChessChat.css';

interface ChatMessage {
  id: string;
  userId: string;
  walletAddress: string;
  displayName: string;
  message: string;
  timestamp: number;
  room: 'public' | 'private';
  inviteCode?: string;
}

interface ChessChatProps {
  isOpen: boolean;
  onMinimize: () => void;
  currentInviteCode?: string;
  isDraggable?: boolean;
  isResizable?: boolean;
  isMobile?: boolean;
  /** Which tab to show when the chat opens. Defaults to 'public'. */
  initialTab?: 'public' | 'clawb' | 'remilia';
}

export const ChessChat: React.FC<ChessChatProps> = ({
  isOpen,
  onMinimize,
  currentInviteCode,
  isDraggable = true,
  isResizable = true,
  isMobile = false,
  initialTab = 'public'
}) => {
  const { address: walletAddress, isConnected } = useAccount();
  const location = useLocation();
  
  // Always false - no Base Mini App support
  const isBaseMiniApp = false;
  
  // Chat state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [newMessage, setNewMessage] = useState('');
  // Start in the room we already know we want: mounting in 'public' and letting the
  // auto-switch effect flip to 'private' costs a wasted 100-message public read and
  // leaves a half-finished load behind.
  const [currentRoom, setCurrentRoom] = useState<'public' | 'private' | 'clawb' | 'remilia'>(
    () => (initialTab === 'clawb' || initialTab === 'remilia' ? initialTab : currentInviteCode ? 'private' : 'public')
  );
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<'checking' | 'connected' | 'disconnected'>('checking');
  const [displayNameMap, setDisplayNameMap] = useState<Record<string, string>>({});
  const [profilePictureMap, setProfilePictureMap] = useState<Record<string, string>>({});

  // Clawb chat state
  const [clawbStatus, setClawbStatus] = useState<ClawbStatus | null>(null);
  const [clawbMessages, setClawbMessages] = useState<ClawbChatMessage[]>([]);
  const [clawbVisitorMessages, setClawbVisitorMessages] = useState<ClawbChatMessage[]>([]);
  const [clawbInput, setClawbInput] = useState('');
  const [clawbSending, setClawbSending] = useState(false);
  
  // Draggable/Resizable state
  const [position, setPosition] = useState({ x: 20, y: 20 });
  const [size, setSize] = useState({ width: 400, height: 500 });
  const [isDragging, setIsDragging] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [resizeStart, setResizeStart] = useState({ x: 0, y: 0, width: 0, height: 0 });
  
  // Refs
  const chatRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fetchedAddressesRef = useRef<Set<string>>(new Set());
  
  // Format wallet address for display
  const formatAddress = (address: string) => {
    return `${address.slice(0, 6)}...${address.slice(-4)}`;
  };
  
  // Get display name for current user
  const getDisplayName = async () => {
    if (!walletAddress) return 'Anonymous';
    try {
      return await getDisplayNameUtil(walletAddress);
    } catch (error) {
      console.error('Error getting display name:', error);
      return formatAddress(walletAddress);
    }
  };
  
  // Scroll to bottom of messages
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };
  
  // Store unsubscribe function for cleanup
  const unsubscribeRef = useRef<(() => void) | null>(null);
  // Pending connection-timeout timer + id of the load it belongs to. Every load must be
  // able to kill the previous load's timer, otherwise an orphaned timer fires later and
  // reports a "connection timeout" on a listener that is actually connected.
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadRunRef = useRef(0);

  // Tear down whatever the previous load left behind and invalidate its callbacks.
  const teardownLoad = useCallback(() => {
    loadRunRef.current += 1;
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (unsubscribeRef.current) {
      unsubscribeRef.current();
      unsubscribeRef.current = null;
    }
  }, []);

  // Load messages from Firebase
  const loadMessages = useCallback(async () => {
    if (!isOpen) {
      return;
    }
    
    // Check if database is available
    if (!database) {
      setError('Firebase not initialized. Please refresh the page.');
      setIsLoading(false);
      setConnectionStatus('disconnected');
      return;
    }
    
    // Cleanup previous listener + its pending timeout
    teardownLoad();
    const runId = loadRunRef.current;
    const isStale = () => loadRunRef.current !== runId;
    const clearLoadTimeout = () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };

    setIsLoading(true);
    setError(null);
    setConnectionStatus('checking');

    // Set timeout - if loading takes more than 15 seconds on mobile, 8 seconds on desktop
    // Mobile may need more time for WebSocket connection to establish
    const timeoutDuration = isMobile ? 15000 : 8000;
    const timeout = setTimeout(() => {
      // A newer load (or unmount) superseded this one — say nothing, touch nothing.
      if (isStale()) return;
      timeoutRef.current = null;
      setIsLoading(false);
      const currentDomain = typeof window !== 'undefined' ? window.location.hostname : 'unknown';
      const protocol = typeof window !== 'undefined' ? window.location.protocol : 'unknown';
      setError(`Firebase connection timeout (${timeoutDuration/1000}s). Current domain: ${currentDomain}. Protocol: ${protocol}. Mobile issue: Check 1) Firebase Console → Authentication → Authorized domains (must include ${currentDomain}), 2) Try WiFi instead of cellular, 3) Check mobile browser console for CORS/WebSocket errors. Tap "Retry".`);
      setConnectionStatus('disconnected');
      // Cleanup listener if timeout fires
      if (unsubscribeRef.current) {
        unsubscribeRef.current();
        unsubscribeRef.current = null;
      }
    }, timeoutDuration);
    timeoutRef.current = timeout;

    try {
      // Double-check database is available (mobile-specific check)
      if (!database) {
        clearLoadTimeout();
        setIsLoading(false);
        setError('Firebase database not initialized. Please refresh the page.');
        setConnectionStatus('disconnected');
        return;
      }

      // Check if site is accessed over HTTP (Firebase WebSocket requires HTTPS)
      if (typeof window !== 'undefined' && window.location.protocol === 'http:') {
        clearLoadTimeout();
        setIsLoading(false);
        setError('Firebase requires HTTPS for WebSocket connections. Please access the site via https://lawb.xyz (not http://).');
        setConnectionStatus('disconnected');
        return;
      }
      
      const db = getFirebaseDatabase();
      const roomPath = currentRoom === 'public' 
        ? 'chess_chat/public/messages'
        : `chess_chat/private/${currentInviteCode}/messages`;
      
      const messagesRef = ref(db, roomPath);
      const messagesQuery = query(messagesRef, orderByChild('timestamp'), limitToLast(100));
      
      // Set up real-time listener (works on both desktop and mobile)
      unsubscribeRef.current = onValue(messagesQuery, (snapshot) => {
        // Only process if this load is still the current one
        if (isStale()) {
          return;
        }

        // Clear timeout on success
        clearLoadTimeout();

        const messagesData: ChatMessage[] = [];
        
        if (snapshot.exists()) {
        snapshot.forEach((childSnapshot) => {
          const message = {
            id: childSnapshot.key!,
            ...childSnapshot.val()
          } as ChatMessage;
          messagesData.push(message);
        });
        }
        
        // Sort by timestamp
        messagesData.sort((a, b) => a.timestamp - b.timestamp);
        setMessages(messagesData);
        setIsLoading(false);
        setConnectionStatus('connected');
        
        // Scroll to bottom after messages load
        setTimeout(scrollToBottom, 100);
      }, (error) => {
        // Only process if this load is still the current one
        if (isStale()) {
          return;
        }

        // Clear timeout on error
        clearLoadTimeout();
        const errorMsg = error.message || 'Connection error';
        const currentDomain = typeof window !== 'undefined' ? window.location.hostname : 'unknown';
        const errorCode = (error as any)?.code || 'unknown';
        setError(`Firebase error: ${errorMsg} (Code: ${errorCode}). Current domain: ${currentDomain}. Check Firebase Console → Authentication → Authorized domains includes this domain. Tap "Retry".`);
        setIsLoading(false);
        setConnectionStatus('disconnected');
      });
      
    } catch (err: any) {
      // Only process if this load is still the current one
      if (isStale()) {
        return;
      }

      // Clear timeout on exception
      clearLoadTimeout();
      const currentDomain = typeof window !== 'undefined' ? window.location.hostname : 'unknown';
      const errorCode = err?.code || 'unknown';
      setError(`Exception: ${err.message || 'Unknown error'} (Code: ${errorCode}). Current domain: ${currentDomain}. Check Firebase Console authorized domains. Tap "Retry".`);
      setIsLoading(false);
      setConnectionStatus('disconnected');
    }
  }, [isOpen, currentRoom, currentInviteCode, isMobile, teardownLoad]);

  // --- Clawb tab: Firebase subscriptions ---
  // Always subscribe to status when chat is open (for the tab status dot)
  useEffect(() => {
    if (!isOpen) return;
    const unsub = listenToClawbStatus(setClawbStatus);
    return unsub;
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || currentRoom !== 'clawb') return;
    const unsub = listenToClawbResponses(setClawbMessages);
    return unsub;
  }, [isOpen, currentRoom]);

  useEffect(() => {
    if (!isOpen || currentRoom !== 'clawb') return;
    const unsub = listenToClawbVisitorMessages(setClawbVisitorMessages);
    return unsub;
  }, [isOpen, currentRoom]);

  // Fetch display names + pfps for Clawb visitor messages
  useEffect(() => {
    if (clawbVisitorMessages.length === 0) return;
    const fetchClawbVisitorNames = async () => {
      const uniqueAddresses = new Set<string>();
      clawbVisitorMessages.forEach(msg => {
        if (msg.author && msg.author !== 'anonymous' && msg.author.startsWith('0x')) {
          uniqueAddresses.add(msg.author.toLowerCase());
        }
      });
      const addressesToFetch = Array.from(uniqueAddresses).filter(addr =>
        !fetchedAddressesRef.current.has(addr) && !displayNameMap[addr]
      );
      if (addressesToFetch.length === 0) return;
      const newNames: Record<string, string> = {};
      const newPics: Record<string, string> = {};
      const promises = addressesToFetch.map(async (addr) => {
        fetchedAddressesRef.current.add(addr);
        try {
          const dn = await getDisplayNameUtil(addr);
          newNames[addr] = dn;
          try {
            const profile = await firebaseProfiles.getProfile(addr);
            newPics[addr] = ipfsToHttp(profile?.profile_picture?.image_url) || '/images/sticker4.png';
          } catch { newPics[addr] = '/images/sticker4.png'; }
        } catch {
          newNames[addr] = formatAddress(addr);
          newPics[addr] = '/images/sticker4.png';
        }
      });
      await Promise.all(promises);
      setDisplayNameMap(prev => ({ ...prev, ...newNames }));
      setProfilePictureMap(prev => ({ ...prev, ...newPics }));
    };
    void fetchClawbVisitorNames();
  }, [clawbVisitorMessages, displayNameMap]);

  // Merged Clawb display messages
  const clawbDisplayMessages = React.useMemo(() => {
    const merged: { id: string; author: string; authorAddress: string; message: string; timestamp: number; isClawb: boolean }[] = [];
    for (const msg of clawbMessages) {
      merged.push({
        id: msg.id,
        author: 'Clawb',
        authorAddress: '',
        message: msg.message,
        timestamp: typeof msg.timestamp === 'number' ? msg.timestamp : 0,
        isClawb: true,
      });
    }
    for (const msg of clawbVisitorMessages) {
      const addr = msg.author?.toLowerCase() || '';
      const resolvedName = msg.author === 'anonymous'
        ? 'anon'
        : displayNameMap[addr] || `${msg.author.slice(0, 6)}...${msg.author.slice(-4)}`;
      merged.push({
        id: msg.id,
        author: resolvedName,
        authorAddress: addr,
        message: msg.message,
        timestamp: typeof msg.timestamp === 'number' ? msg.timestamp : 0,
        isClawb: false,
      });
    }
    merged.sort((a, b) => a.timestamp - b.timestamp);
    return merged;
  }, [clawbMessages, clawbVisitorMessages, displayNameMap]);

  // Send message to Clawb
  const sendClawbMsg = useCallback(async () => {
    const text = clawbInput.trim();
    if (!text || clawbSending) return;
    setClawbSending(true);
    setClawbInput('');
    try {
      const author = walletAddress || 'anonymous';
      const page = location.pathname;
      await sendClawbMessage(text, author, page);
    } catch (err) {
      console.error('[ClawbChat] Failed to send:', err);
      setClawbInput(text);
    } finally {
      setClawbSending(false);
    }
  }, [clawbInput, clawbSending, walletAddress, location.pathname]);

  // Send message to Firebase
  const sendMessage = async () => {
    if (!newMessage.trim() || !isConnected || !walletAddress) return;
    
    const displayName = await getDisplayName();
    
    const messageData = {
      userId: walletAddress,
      walletAddress: walletAddress,
      displayName: displayName,
      message: newMessage.trim(),
      timestamp: Date.now(),
      room: currentRoom,
      ...(currentRoom === 'private' && { inviteCode: currentInviteCode })
    };
    
    try {
      const db = getFirebaseDatabase();
      const roomPath = currentRoom === 'public' 
        ? 'chess_chat/public/messages'
        : `chess_chat/private/${currentInviteCode}/messages`;
      
      const messagesRef = ref(db, roomPath);
      await push(messagesRef, messageData);
      
      setNewMessage('');
      inputRef.current?.focus();
      
      // Update display name map for current user
      setDisplayNameMap(prev => ({
        ...prev,
        [walletAddress.toLowerCase()]: displayName
      }));
      
    } catch (err) {
      console.error('Error sending message:', err);
      setError('Failed to send message');
    }
  };
  
  // Handle Enter key press
  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  };
  
  // Draggable functionality
  const handleMouseDown = (e: React.MouseEvent) => {
    if (!isDraggable || isBaseMiniApp) return;
    
    e.preventDefault();
    setIsDragging(true);
    const rect = chatRef.current?.getBoundingClientRect();
    if (rect) {
      setDragOffset({
        x: e.clientX - rect.left,
        y: e.clientY - rect.top
      });
    }
  };
  
  const handleMouseMove = useCallback((e: MouseEvent) => {
    if (isDragging) {
      setPosition({
        x: e.clientX - dragOffset.x,
        y: e.clientY - dragOffset.y
      });
    }
  }, [isDragging, dragOffset]);
  
  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
    setIsResizing(false);
  }, []);
  
  // Resizable functionality
  const handleResizeStart = (e: React.MouseEvent) => {
    if (!isResizable) return;
    
    e.preventDefault();
    e.stopPropagation();
    setIsResizing(true);
    setResizeStart({
      x: e.clientX,
      y: e.clientY,
      width: size.width,
      height: size.height
    });
  };
  
  const handleResizeMove = useCallback((e: MouseEvent) => {
    if (isResizing) {
      const deltaX = e.clientX - resizeStart.x;
      const deltaY = e.clientY - resizeStart.y;
      
      setSize({
        width: Math.max(300, resizeStart.width + deltaX),
        height: Math.max(400, resizeStart.height + deltaY)
      });
    }
  }, [isResizing, resizeStart]);
  
  // Switch between public, private, and clawb chat
  const switchToPublic = () => {
    setCurrentRoom('public');
  };
  
  const switchToPrivate = () => {
    if (currentInviteCode) {
      setCurrentRoom('private');
    }
  };

  const switchToClawb = () => {
    setCurrentRoom('clawb');
  };

  // RemiliaNET global chat, read-only mirror (owner directive 2026-09-08: this room
  // replaces the site's own public chat once posting lands).
  const switchToRemilia = () => {
    setCurrentRoom('remilia');
  };
  
  // Effects
  useEffect(() => {
    if (isOpen) {
      void loadMessages();
    }
    
    return () => {
      // Cleanup Firebase listener AND the pending connection timeout
      teardownLoad();
    };
  }, [isOpen, currentRoom, currentInviteCode, loadMessages, teardownLoad]);
  
  useEffect(() => {
    if (isDragging || isResizing) {
      document.addEventListener('mousemove', isDragging ? handleMouseMove : handleResizeMove);
      document.addEventListener('mouseup', handleMouseUp);
      
      return () => {
        document.removeEventListener('mousemove', isDragging ? handleMouseMove : handleResizeMove);
        document.removeEventListener('mouseup', handleMouseUp);
      };
    }
  }, [isDragging, isResizing, handleMouseMove, handleResizeMove, handleMouseUp]);
  
  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  // Scroll to bottom when Clawb messages update
  useEffect(() => {
    if (currentRoom === 'clawb') {
      scrollToBottom();
    }
  }, [clawbDisplayMessages, currentRoom]);
  
  // Fetch display names and profile pictures for all unique wallet addresses in messages
  useEffect(() => {
    if (messages.length === 0) return;
    
    const fetchDisplayNamesAndPictures = async () => {
      const uniqueAddresses = new Set<string>();
      messages.forEach(msg => {
        if (msg.walletAddress) {
          uniqueAddresses.add(msg.walletAddress.toLowerCase());
        }
      });
      
      const addressesToFetch = Array.from(uniqueAddresses).filter(addr => 
        !fetchedAddressesRef.current.has(addr) && !displayNameMap[addr]
      );
      
      if (addressesToFetch.length === 0) return;
      
      const newDisplayNameMap: Record<string, string> = {};
      const newProfilePictureMap: Record<string, string> = {};
      const promises = addressesToFetch.map(async (addr) => {
        fetchedAddressesRef.current.add(addr);
        try {
          const displayName = await getDisplayNameUtil(addr);
          newDisplayNameMap[addr] = displayName;
          
          // Fetch profile picture
          try {
            const profile = await firebaseProfiles.getProfile(addr);
            if (profile?.profile_picture?.image_url) {
              newProfilePictureMap[addr] = ipfsToHttp(profile.profile_picture.image_url);
            } else {
              newProfilePictureMap[addr] = '/images/sticker4.png';
            }
          } catch (profileError) {
            newProfilePictureMap[addr] = '/images/sticker4.png';
          }
        } catch (error) {
          console.error(`Error fetching display name for ${addr}:`, error);
          newDisplayNameMap[addr] = formatAddress(addr);
          newProfilePictureMap[addr] = '/images/sticker4.png';
        }
      });
      
      await Promise.all(promises);
      setDisplayNameMap(prev => ({ ...prev, ...newDisplayNameMap }));
      setProfilePictureMap(prev => ({ ...prev, ...newProfilePictureMap }));
    };
    
    void fetchDisplayNamesAndPictures();
  }, [messages, displayNameMap]);
  
  // When initialTab prop changes (e.g. clicking Clawb model), switch to that tab
  useEffect(() => {
    if (isOpen && initialTab === 'clawb') {
      setCurrentRoom('clawb');
    }
  }, [initialTab, isOpen]);

  // Auto-switch to private chat when in a game, or ensure public when no invite code
  useEffect(() => {
    if (currentInviteCode && currentRoom === 'public') {
      setCurrentRoom('private');
    } else if (!currentInviteCode) {
      // Default to public when there's no invite code (but not if on clawb tab)
      if (currentRoom === 'private') {
        setCurrentRoom('public');
      }
    }
  }, [currentInviteCode]);
  
  // Reset to public room when chat opens without invite code (but not if on clawb tab)
  useEffect(() => {
    if (isOpen && !currentInviteCode && currentRoom === 'private') {
      setCurrentRoom('public');
    }
  }, [isOpen, currentInviteCode, currentRoom]);
  
  const mobileStyle = isMobile || isBaseMiniApp;
  
  if (!isOpen) {
    return null;
  }
  
  // Detect if we're inside a Popup: when isDraggable and isResizable are both false,
  // it means we're inside a Popup (Popup handles dragging/resizing)
  const isInsidePopup = !isDraggable && !isResizable;
  
  const chatStyle = mobileStyle ? (isInsidePopup ? {
    // Inside Popup: fill the parent wrapper (which already compensates for Popup padding)
    position: 'relative' as const,
    width: '100%' as const,
    height: '100%' as const,
    display: 'flex' as const,
    flexDirection: 'column' as const,
    boxSizing: 'border-box' as const,
    pointerEvents: 'auto' as const,
    visibility: 'visible' as const,
    opacity: 1,
    background: '#c0c0c0' as const,
    border: 'none' as const, // Popup already has border
    margin: 0,
    padding: 0,
    zIndex: 1,
    overflow: 'hidden' as const,
    minHeight: 0,
    flex: 1
  } : {
    // Standalone: fixed positioning - use viewport units to ensure full screen coverage
    position: 'fixed' as const,
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    width: '100vw' as const,
    height: '100vh' as const,
    zIndex: 999998, // Below navbar (999999) but above other elements
    pointerEvents: 'auto' as const, // Ensure chat can receive clicks
    display: 'flex' as const,
    flexDirection: 'column' as const,
    boxSizing: 'border-box' as const,
    visibility: 'visible' as const,
    opacity: 1,
    background: '#c0c0c0' as const, // Explicit background so we can see it
    border: '2px outset #fff' as const,
    margin: 0,
    padding: '12px',
    paddingBottom: '72px' // 60px taskbar + 12px padding
  }) : (isInsidePopup ? {
    // Desktop inside Popup: fill the parent container
    position: 'relative' as const,
    width: '100%' as const,
    height: '100%' as const,
    display: 'flex' as const,
    flexDirection: 'column' as const,
    boxSizing: 'border-box' as const,
    pointerEvents: 'auto' as const,
    visibility: 'visible' as const,
    opacity: 1,
    background: '#c0c0c0' as const,
    border: 'none' as const, // Popup already has border
    margin: 0,
    padding: 0,
    zIndex: 1,
    overflow: 'hidden' as const,
    minHeight: 0,
    flex: 1
  } : {
    // Desktop standalone: fixed positioning with draggable/resizable
    position: 'fixed' as const,
    left: position.x,
    top: position.y,
    width: size.width,
    height: size.height,
    zIndex: 999998, // Below navbar (999999) but above other elements
    pointerEvents: 'auto' as const,
    visibility: 'visible' as const,
    opacity: 1
  });
  
  return (
    <div
      ref={chatRef}
      className={`chess-chat-window ${mobileStyle ? 'mobile' : 'desktop'}`}
      style={chatStyle}
    >
      {/* Chat Header - only show when not inside a Popup */}
      {!isInsidePopup && (
        <div 
          className="chat-header"
          onMouseDown={isDraggable ? handleMouseDown : undefined}
          style={{ cursor: isDraggable ? 'move' : 'default' }}
        >
          <div className="chat-title">
            <span className="chat-icon">💬</span>
            {currentRoom === 'public' ? 'Public Chat' : currentRoom === 'remilia' ? 'RemiliaNET' : 'Game Chat'}
          </div>
          <div className="chat-controls">
            <button className="chat-btn minimize-btn" onClick={onMinimize}>_</button>
          </div>
        </div>
      )}
      
      {/* Chat Room Tabs */}
      <div className="chat-tabs">
        <button
          className={`chat-tab ${currentRoom === 'public' ? 'active' : ''}`}
          onClick={switchToPublic}
        >
          Public Chat
        </button>
        {currentInviteCode && (
          <button
            className={`chat-tab ${currentRoom === 'private' ? 'active' : ''}`}
            onClick={switchToPrivate}
          >
            Game
          </button>
        )}
        <button
          className={`chat-tab ${currentRoom === 'remilia' ? 'active' : ''}`}
          onClick={switchToRemilia}
          title="RemiliaNET global chat — live, read-only"
        >
          RemiliaNET
        </button>
        <button
          className={`chat-tab ${currentRoom === 'clawb' ? 'active' : ''}`}
          onClick={switchToClawb}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            Clawb
            <span
              className={`clawb-tab-status-dot ${clawbStatus?.online ? 'online' : 'offline'}`}
              title={clawbStatus?.online ? (clawbStatus.current_activity || 'online') : 'offline'}
            />
          </span>
        </button>
      </div>
      
      {/* Messages Area — RemiliaNET (static mirror, no Firebase) */}
      {currentRoom === 'remilia' && <RemichatFeed isMobile={isMobile} />}

      {/* Messages Area — Public / Private */}
      {currentRoom !== 'clawb' && currentRoom !== 'remilia' && (
        <>
          <div className="chat-messages">
            {/* Connection Status */}
            {connectionStatus === 'checking' && (
              <div className="chat-status" style={{ padding: '10px', textAlign: 'center', color: '#666' }}>
                Checking connection...
              </div>
            )}
            {connectionStatus === 'disconnected' && !error && (
              <div className="chat-status" style={{ padding: '10px', textAlign: 'center', color: '#d00', fontWeight: 'bold' }}>
                ⚠️ Disconnected from Firebase
              </div>
            )}
            
            {isLoading && (
              <div className="chat-loading" style={{ padding: '10px', textAlign: 'center' }}>
                Loading messages... {connectionStatus === 'checking' && '(Testing connection)'}
              </div>
            )}
            
            {error && (
              <div className="chat-error" style={{ 
                padding: '15px', 
                margin: '10px', 
                background: '#fee', 
                border: '1px solid #fcc',
                borderRadius: '4px',
                textAlign: 'center'
              }}>
                <div style={{ marginBottom: '10px', fontWeight: 'bold' }}>{error}</div>
                <button
                  onClick={() => {
                    setError(null);
                    void loadMessages();
                  }}
                  style={{
                    padding: '8px 16px',
                    background: '#4CAF50',
                    color: 'white',
                    border: 'none',
                    borderRadius: '4px',
                    cursor: 'pointer',
                    fontSize: '14px',
                    fontWeight: 'bold'
                  }}
                >
                  Retry
                </button>
              </div>
            )}
            
            {!isConnected && (
              <div className="chat-notice">
                Connect your wallet to send messages
              </div>
            )}
            
            {messages.map((message) => {
              const walletAddr = message.walletAddress?.toLowerCase() || '';
              const displayName = displayNameMap[walletAddr] || message.displayName;
              const profilePicture = profilePictureMap[walletAddr] || '/images/sticker4.png';
              return (
                <div key={message.id} className="chat-message">
                  <div className="message-header">
                    {!isMobile && (
                      <img 
                        src={profilePicture}
                        alt=""
                        onError={(e) => {
                          e.currentTarget.src = '/images/sticker4.png';
                        }}
                        style={{
                          width: '28px',
                          height: '28px',
                          borderRadius: '0',
                          objectFit: 'cover',
                          border: '2px solid rgba(0, 0, 0, 0.3)',
                          marginRight: '10px',
                          flexShrink: 0,
                          boxShadow: '0 1px 3px rgba(0, 0, 0, 0.2)'
                        }}
                      />
                    )}
                    <span className="message-author">
                      {displayName}
                    </span>
                    <span className="message-time">
                      {new Date(message.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                  <div className="message-content">
                    {message.message}
                  </div>
                </div>
              );
            })}
            
            <div ref={messagesEndRef} />
          </div>
          
          {/* Input Area — Public / Private */}
          <div className="chat-input-area">
            <input
              ref={inputRef}
              type="text"
              value={newMessage}
              onChange={(e) => setNewMessage(e.target.value)}
              onKeyPress={handleKeyPress}
              placeholder={isConnected ? "Type your message..." : "Connect wallet to chat"}
              disabled={!isConnected}
              className="chat-input"
            />
            <button
              onClick={() => void sendMessage()}
              disabled={!isConnected || !newMessage.trim()}
              className="chat-send-btn"
            >
              Send
            </button>
          </div>
        </>
      )}

      {/* Messages Area — Clawb */}
      {currentRoom === 'clawb' && (
        <>
          <div className="chat-messages clawb-messages">
            {clawbDisplayMessages.length === 0 && (
              <div className="clawb-chat-welcome-inline">
                <div style={{ fontSize: '28px', marginBottom: '8px' }}>🦞</div>
                <div>the sea remembers. ask me anything about lawb.xyz, chess, minting, or just say hi.</div>
              </div>
            )}

            {clawbDisplayMessages.map((msg) => {
              const visitorPfp = !msg.isClawb && msg.authorAddress
                ? (profilePictureMap[msg.authorAddress] || '/images/sticker4.png')
                : '';
              return (
              <div
                key={msg.id}
                className={`chat-message clawb-msg ${msg.isClawb ? 'clawb-author' : 'visitor-author'}`}
              >
                <div className="message-header">
                  {!msg.isClawb && !isMobile && (
                    <img
                      src={visitorPfp}
                      alt=""
                      onError={(e) => { e.currentTarget.src = '/images/sticker4.png'; }}
                      style={{
                        width: '20px', height: '20px', borderRadius: '50%',
                        objectFit: 'cover', marginRight: '4px', flexShrink: 0,
                        border: '1px solid rgba(255,255,255,0.15)',
                        boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                      }}
                    />
                  )}
                  <span className="message-author" style={msg.isClawb ? { color: '#48bb78' } : undefined}>
                    {msg.isClawb ? '🦞 Clawb' : msg.author}
                  </span>
                  {msg.timestamp > 0 && (
                    <span className="message-time">
                      {new Date(msg.timestamp).toLocaleTimeString()}
                    </span>
                  )}
                </div>
                <div className="message-content" style={msg.isClawb ? {
                  fontFamily: '"Orbitron", "Share Tech Mono", "Liberation Mono", monospace',
                  fontSize: '11px',
                  paddingLeft: '0',
                } : { paddingLeft: '0' }}>
                  {msg.message}
                </div>
              </div>
              );
            })}

            <div ref={messagesEndRef} />
          </div>

          {/* Input Area — Clawb */}
          <div className="chat-input-area">
            <input
              type="text"
              value={clawbInput}
              onChange={(e) => setClawbInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendClawbMsg();
                }
              }}
              placeholder={clawbStatus?.online ? 'ask clawb something...' : 'clawb is offline — leave a message'}
              disabled={clawbSending}
              className="chat-input"
            />
            <button
              onClick={() => void sendClawbMsg()}
              disabled={!clawbInput.trim() || clawbSending}
              className="chat-send-btn"
            >
              {clawbSending ? '...' : 'Send'}
            </button>
          </div>
        </>
      )}
      
      {/* Resize Handle */}
      {isResizable && !isBaseMiniApp && (
        <div
          className="chat-resize-handle"
          onMouseDown={handleResizeStart}
        />
      )}
    </div>
  );
};
