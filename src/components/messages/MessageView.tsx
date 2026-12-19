'use client';

import { useState, useEffect, useRef } from 'react';
import { ContactWithHistory, MessageHistory, CustomSettings } from '@/types/campaign';
import { SquareCheckBig, Loader2, ArrowLeft, FileText, Clock, Check, CheckCheck, AlertCircle } from 'lucide-react';
import LeadStatusRibbon from './LeadStatusRibbon';
import SendTemplateDialog from './SendTemplateDialog';
import { SERVICE_WINDOW_MS } from '@/lib/template-message';
import { formatPhoneNumber } from '@/lib/phone-format';

interface MessageViewProps {
  contact: ContactWithHistory;
  messages: MessageHistory[];
  loading: boolean;
  onMessageSent?: () => void; // Callback to refresh messages after sending
  onSilentRefresh?: () => void; // Callback for silent refresh (no loading state)
  unreadCount?: number;
  onMessagesRead?: () => void; // Callback when messages are marked as read
  customSettings?: CustomSettings | null;
  onContactUpdate?: (contact: ContactWithHistory) => void; // Callback when contact is updated
  onBack?: () => void; // Phones: go back to the contact list
}

const formatMessageTime = (date: string) => {
  // Parse UTC date and convert to local time
  const messageDate = new Date(date + (date.includes('Z') ? '' : 'Z'));
  return messageDate.toLocaleTimeString([], { 
    hour: '2-digit', 
    minute: '2-digit',
    hour12: true 
  });
};

const formatDateGroup = (date: string) => {
  // Parse UTC date and convert to local time
  const messageDate = new Date(date + (date.includes('Z') ? '' : 'Z'));
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  
  if (messageDate.toDateString() === now.toDateString()) {
    return 'Today';
  } else if (messageDate.toDateString() === yesterday.toDateString()) {
    return 'Yesterday';
  } else {
    return messageDate.toLocaleDateString('en-US', { 
      month: 'long', 
      day: 'numeric', 
      year: 'numeric' 
    });
  }
};

const groupMessagesByDate = (messages: MessageHistory[]) => {
  // Ensure messages is an array and not null/undefined
  if (!Array.isArray(messages) || messages.length === 0) {
    return [];
  }
  
  const groups: { [date: string]: MessageHistory[] } = {};
  
  messages.forEach(message => {
    // Parse UTC date and convert to local time for grouping
    const messageDate = new Date(message.created_date + (message.created_date.includes('Z') ? '' : 'Z'));
    const dateKey = messageDate.toDateString();
    if (!groups[dateKey]) {
      groups[dateKey] = [];
    }
    groups[dateKey].push(message);
  });
  
  return Object.entries(groups).map(([dateKey, msgs]) => ({
    date: dateKey,
    dateLabel: formatDateGroup(msgs[0].created_date),
    messages: msgs
  }));
};

const parseUtc = (date: string) => new Date(date + (date.includes('Z') ? '' : 'Z'));

const formatDuration = (ms: number) => {
  const minutes = Math.max(1, Math.floor(ms / 60000));
  if (minutes >= 48 * 60) return `${Math.floor(minutes / 1440)} days`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
};

// WhatsApp delivery receipts (n8n updates wa_message_history.status):
// sent = one tick, delivered = two ticks, read = two blue ticks.
const STATUS_INFO: Record<string, { label: string; className: string; Icon: typeof Check }> = {
  sent: { label: 'Sent', className: 'text-blue-100/80', Icon: Check },
  delivered: { label: 'Delivered', className: 'text-blue-100/80', Icon: CheckCheck },
  read: { label: 'Read', className: 'text-cyan-300', Icon: CheckCheck },
  pending: { label: 'Sending…', className: 'text-blue-100/80', Icon: Clock },
  queued: { label: 'Queued', className: 'text-blue-100/80', Icon: Clock },
  // Older campaign rows were saved as 'Draft' after WhatsApp accepted them.
  draft: { label: 'Sent', className: 'text-blue-100/80', Icon: Check },
  failed: { label: 'Not delivered', className: 'text-red-200', Icon: AlertCircle },
};

const StatusTicks = ({ status }: { status: string }) => {
  const info = STATUS_INFO[String(status || '').toLowerCase()];
  if (!info) return null;
  const { Icon, label, className } = info;
  return (
    <span className={`ml-1 inline-flex items-center cursor-help ${className}`} title={label} aria-label={label}>
      <Icon className="h-3.5 w-3.5" strokeWidth={2.5} />
    </span>
  );
};

// n8n appends the failure reason to the message text after this marker.
const FAILURE_MARKER = '\n\n⚠️ Not sent: ';
const splitFailure = (text: string) => {
  const at = (text || '').indexOf(FAILURE_MARKER);
  return at === -1
    ? { body: text, failure: '' }
    : { body: text.slice(0, at), failure: text.slice(at + FAILURE_MARKER.length) };
};

const statusSignature = (list: MessageHistory[]) => list.map((m) => `${m.id}:${m.status}`).join('|');

export default function MessageView({ contact, messages, loading, onMessageSent, onSilentRefresh, unreadCount = 0, onMessagesRead, customSettings, onContactUpdate, onBack }: MessageViewProps) {
  const [messageText, setMessageText] = useState('');
  const [sending, setSending] = useState(false);
  const [markingAsRead, setMarkingAsRead] = useState(false);
  const [localUnreadCount, setLocalUnreadCount] = useState(unreadCount);
  const [showTemplateDialog, setShowTemplateDialog] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const currentContactRef = useRef(contact);
  
  // Update ref when contact changes
  useEffect(() => {
    currentContactRef.current = contact;
  }, [contact]);

  // Re-check the 24-hour window every minute.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  // WhatsApp customer service window: free-form messages are allowed only within
  // 24 hours of the customer's last message. Otherwise an approved template must
  // be sent, and the window opens again when the customer replies.
  const lastIncoming = [...messages].reverse().find((m) => m.message_type === 'Incoming');
  const windowClosesAt = lastIncoming ? parseUtc(lastIncoming.created_date).getTime() + SERVICE_WINDOW_MS : 0;
  const windowOpen = windowClosesAt > now;

  // Message direction detection using message_type field
  const getMessageDirection = (message: MessageHistory) => {
    // message_type contains 'Outgoing' or 'Incoming'
    return message.message_type === 'Outgoing';
  };

  // Scroll to bottom function
  const scrollToBottom = () => {
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  };

  // Auto-scroll to bottom when messages change and sync unread count
  useEffect(() => {
    scrollToBottom();
    setLocalUnreadCount(unreadCount);
  }, [messages, unreadCount]);

  // Scroll to bottom when component first loads or contact changes
  useEffect(() => {
    if (!loading && messages.length > 0) {
      // Use setTimeout to ensure DOM is updated
      setTimeout(scrollToBottom, 100);
    }
  }, [loading, contact?.lead_id, messages.length]);

  // Polling for new incoming messages with improved logic
  useEffect(() => {
    if (!contact?.lead_id || (!onMessageSent && !onSilentRefresh)) return;

    let isPolling = false;

    const checkForNewMessages = async () => {
      // Prevent overlapping polls
      if (isPolling) return;
      
      // Don't poll when tab is not active or when sending a message
      if (document.hidden || sending) return;
      
      isPolling = true;
      
      try {
        const currentContact = currentContactRef.current;
        if (!currentContact?.lead_id) return;
        
        const response = await fetch(`/api/messages/${currentContact.lead_id}`);
        if (response.ok) {
          const newMessages = await response.json();
          
          // Delivery receipts change only the status of existing messages.
          const statusChanged = newMessages.length === messages.length &&
            statusSignature(newMessages) !== statusSignature(messages);
          if (statusChanged) {
            if (onSilentRefresh) onSilentRefresh();
            else if (onMessageSent) onMessageSent();
            return;
          }

          // Check if there are new messages (more robust comparison)
          const currentMessageCount = messages.length;
          if (newMessages.length > currentMessageCount && currentMessageCount > 0) {
            console.log(`New messages detected: ${newMessages.length - currentMessageCount} new message(s)`);
            
            // Check if the latest message is actually new (not just a status update)
            const latestNewMessage = newMessages[newMessages.length - 1];
            const latestCurrentMessage = messages[messages.length - 1];
            
            const isActuallyNewMessage = !latestCurrentMessage || 
              latestNewMessage.id !== latestCurrentMessage.id ||
              latestNewMessage.created_date !== latestCurrentMessage.created_date;
            
            if (isActuallyNewMessage) {
              // Show browser notification for new incoming messages
              if (Notification.permission === 'granted' && latestNewMessage.message_type === 'Incoming') {
                new Notification(`New message from ${currentContact.name}`, {
                  body: latestNewMessage.message_text.substring(0, 100) + (latestNewMessage.message_text.length > 100 ? '...' : ''),
                  icon: '/favicon.ico',
                  tag: `message-${currentContact.lead_id}-${latestNewMessage.id}` // Prevent duplicate notifications
                });
              }
              
              // Use silent refresh to avoid blinking effect
              if (onSilentRefresh) {
                onSilentRefresh();
              } else if (onMessageSent) {
                onMessageSent();
              }
            }
          }
          

        }
      } catch (error) {
        console.error('Error checking for new messages:', error);
      } finally {
        isPolling = false;
      }
    };

    // Request notification permission on first load
    if (Notification.permission === 'default') {
      Notification.requestPermission().then(permission => {
        if (permission === 'granted') {
          console.log('Browser notifications enabled for new messages');
        }
      });
    }



    // Set up polling every 12 seconds (slightly longer to reduce server load)
    const pollTimer = setInterval(checkForNewMessages, 12000);

    // Check immediately but with a small delay to avoid initial race conditions
    const initialTimeout = setTimeout(checkForNewMessages, 2000);

    return () => {
      clearInterval(pollTimer);
      clearTimeout(initialTimeout);
      isPolling = false;
    };
  }, [contact?.lead_id, messages, onMessageSent, onSilentRefresh, sending, contact.name]);

  const getPhoneNumber = () => {
    // Get phone number from messages - for outgoing messages, use to_number, for incoming use from_number
    let phoneNumber = '';
    if (messages.length > 0) {
      // Find the most recent incoming message to get the contact's phone number
      const incomingMessage = [...messages].reverse().find(msg => msg.message_type === 'Incoming');
      if (incomingMessage) {
        phoneNumber = incomingMessage.from_number;
      } else {
        // If no incoming messages, use to_number from outgoing messages
        const outgoingMessage = messages.find(msg => msg.message_type === 'Outgoing');
        phoneNumber = outgoingMessage?.to_number || '';
      }
    }
    return phoneNumber;
  };

  const postMessage = (extra: Record<string, unknown>) => {
    // Get campaign_id from the most recent message if available
    const campaignId = messages.length > 0 ? messages[messages.length - 1].campaign_id : undefined;
    return fetch('/api/messages/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lead_id: contact.lead_id,
        phone_number: getPhoneNumber(),
        name: contact.name,
        campaign_id: campaignId,
        ...extra,
      }),
    }).then((res) => res.json());
  };

  const contactPhone = contact.phone_number || getPhoneNumber();

  const handleSendTemplate = async (templateName: string, values: Record<string, string>) => {
    setSending(true);
    try {
      const result = await postMessage({ template: { name: templateName, values } });
      if (!result.success) return result.error || 'Could not send the template';
      onMessageSent?.();
      setTimeout(scrollToBottom, 300);
      return null;
    } catch {
      return 'Could not send the template. Please try again.';
    } finally {
      setSending(false);
    }
  };

  const handleSendMessage = async () => {
    if (!messageText.trim() || sending || !windowOpen) return;

    setSending(true);
    try {
      const result = await postMessage({ message_content: messageText.trim() });

      if (result.success) {
        setMessageText(''); // Clear input
        // Call callback to refresh messages
        if (onMessageSent) {
          onMessageSent();
        }
        // Scroll to bottom after sending message
        setTimeout(scrollToBottom, 300);
      } else {
        console.error('Failed to send message:', result.error);
        alert('Failed to send message: ' + (result.error || 'Unknown error'));
      }
    } catch (error) {
      console.error('Error sending message:', error);
      alert('Error sending message. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex flex-col">
        {/* Header */}
        <div className="p-4 border-b border-gray-200 bg-white">
          <div className="flex items-center">
            <div className="w-10 h-10 bg-gray-200 rounded-full mr-3 animate-pulse"></div>
            <div className="space-y-1">
              <div className="h-4 bg-gray-200 rounded w-32 animate-pulse"></div>
              <div className="h-3 bg-gray-200 rounded w-20 animate-pulse"></div>
            </div>
          </div>
        </div>

        {/* Messages Loading */}
        <div className="flex-1 p-4 space-y-4">
          {[...Array(6)].map((_, i) => (
            <div key={i} className={`flex ${i % 2 === 0 ? 'justify-start' : 'justify-end'}`}>
              <div className="max-w-xs">
                <div className="h-12 bg-gray-200 rounded-lg animate-pulse"></div>
                <div className="h-3 bg-gray-200 rounded w-16 mt-1 animate-pulse"></div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      {/* Header - Fixed at top */}
      <div className="flex-shrink-0 px-3 py-3 sm:p-4 border-b border-gray-200 bg-white">
        <div className="flex items-start sm:items-center">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="md:hidden -ml-1 mr-2 p-2 rounded-full hover:bg-gray-100"
              aria-label="Back to contacts"
            >
              <ArrowLeft className="h-5 w-5 text-gray-700" />
            </button>
          )}
          <div className="w-10 h-10 shrink-0 bg-gray-300 rounded-full flex items-center justify-center mr-3">
            <span className="text-gray-600 font-medium">
              {contact.name ? contact.name.charAt(0).toUpperCase() : '?'}
            </span>
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg font-semibold text-gray-900 truncate">
                  {contact.name || 'Unknown Contact'}
                </h2>
                {contactPhone && (
                  <a
                    href={`tel:+${contactPhone.replace(/\D/g, '')}`}
                    className="text-xs sm:text-sm text-gray-500 hover:text-blue-600 tabular-nums"
                    title="Call this number"
                  >
                    {formatPhoneNumber(contactPhone)}
                  </a>
                )}
              </div>
              <div className="flex items-center gap-3 overflow-x-auto -mx-1 px-1">
                {/* Lead Status Ribbon */}
                {customSettings?.field_configurations?.lead_status && (
                  <LeadStatusRibbon
                    leadId={contact.lead_id}
                    currentStatus={contact.lead_status}
                    statusOptions={customSettings.field_configurations.lead_status.options}
                    onStatusChange={(newStatus) => {
                      // Update the contact object with new status
                      const updatedContact = { ...contact, lead_status: newStatus };
                      if (onContactUpdate) {
                        onContactUpdate(updatedContact);
                      }
                    }}
                  />
                )}
                
                {localUnreadCount > 0 && (
                  <div className="relative">
                    <button
                      onClick={async () => {
                        if (localUnreadCount === 0) return;
                        setMarkingAsRead(true);
                        try {
                          const unreadMessageIds = messages
                            .filter(msg => !msg.is_read && msg.message_type === 'Incoming')
                            .map(msg => msg.id);

                          if (unreadMessageIds.length === 0) return;

                          const response = await fetch(`/api/messages/${contact.lead_id}/read`, {
                            method: 'PUT',
                            headers: {
                              'Content-Type': 'application/json',
                            },
                            body: JSON.stringify({
                              messageIds: unreadMessageIds
                            }),
                          });

                          if (response.ok) {
                            setLocalUnreadCount(0);
                            if (onMessagesRead) {
                              onMessagesRead();
                            }
                            if (onSilentRefresh) {
                              onSilentRefresh();
                            } else if (onMessageSent) {
                              onMessageSent();
                            }
                          }
                        } catch (error) {
                          console.error('Error marking messages as read:', error);
                        } finally {
                          setMarkingAsRead(false);
                        }
                      }}
                      disabled={markingAsRead}
                      title={markingAsRead 
                        ? 'Marking messages as read...' 
                        : `Mark ${localUnreadCount} message${localUnreadCount === 1 ? '' : 's'} as read`}
                      className="p-2 text-blue-600 hover:bg-blue-50 disabled:text-blue-400 disabled:bg-gray-50 rounded-md transition-colors duration-200"
                    >
                      {markingAsRead ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                      ) : (
                        <SquareCheckBig className="w-5 h-5" />
                      )}
                    </button>
                    {/* Unread count badge */}
                    <span className="absolute -top-1 -right-1 bg-red-500 text-white text-xs rounded-full w-5 h-5 flex items-center justify-center font-medium shadow-sm">
                      {localUnreadCount}
                    </span>
                  </div>
                )}
              </div>
              {/* Removed polling indicator to avoid UI distraction */}
            </div>
          </div>
        </div>
      </div>

      {/* Messages Container - Scrollable */}
      <div className="flex-1 overflow-y-auto bg-gray-50" ref={messagesContainerRef}>
        <div className="p-4 min-h-full flex flex-col">
          {messages.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-gray-500">
              <div className="text-center">
                <div className="text-4xl mb-2">💬</div>
                <p>No messages yet</p>
              </div>
              {/* Invisible element for scroll targeting */}
              <div ref={messagesEndRef} />
            </div>
          ) : (
            <div className="flex-1">
              {groupMessagesByDate(messages || []).map((group) => (
                <div key={group.date} className="mb-6">
                  {/* Date Header */}
                  <div className="flex justify-center mb-4">
                    <div className="bg-white px-3 py-1 rounded-full shadow-sm border text-xs text-gray-600">
                      {group.dateLabel}
                    </div>
                  </div>
                  
                  {/* Messages for this date */}
                  <div className="space-y-3">
                    {group.messages.map((message) => {
                      const isOutgoing = getMessageDirection(message);
                      const { body, failure } = splitFailure(message.message_text);
                      const failed = isOutgoing && String(message.status).toLowerCase() === 'failed';
                      
                      return (
                        <div
                          key={message.id}
                          className={`flex ${isOutgoing ? 'justify-end' : 'justify-start'}`}
                        >
                          <div className={`max-w-[85%] sm:max-w-xs lg:max-w-md xl:max-w-lg ${isOutgoing ? 'text-right' : 'text-left'}`}>
                            <div
                              className={`
                                p-3 rounded-lg inline-block relative
                                ${isOutgoing 
                                  ? `${failed ? 'bg-blue-400' : 'bg-blue-500'} text-white rounded-br-sm` 
                                  : 'bg-white text-gray-900 rounded-bl-sm shadow-sm border'
                                }
                              `}
                            >
                              {message.header_image_url && (
                                <a href={message.header_image_url} target="_blank" rel="noopener noreferrer" className="block mb-2">
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={message.header_image_url}
                                    alt="Template header image"
                                    loading="lazy"
                                    className="rounded-md w-full max-h-80 object-cover bg-white/20"
                                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                                  />
                                </a>
                              )}
                              <pre className={`text-sm whitespace-pre-wrap font-sans ${isOutgoing ? 'text-left' : ''}`}>{body}</pre>

                              {/* Time and Status in message bubble */}
                              <div className={`flex items-center justify-end mt-2 text-xs ${isOutgoing ? 'text-blue-100' : 'text-gray-500'}`}>
                                <span title={`${isOutgoing ? 'Sent' : 'Received'} at ${formatMessageTime(message.created_date)}`} className="cursor-help">
                                  {formatMessageTime(message.created_date)}
                                </span>
                                {isOutgoing && <StatusTicks status={message.status} />}
                                {/* Status tooltip for incoming messages */}
                                {!isOutgoing && (
                                  <span 
                                    className={`ml-1 cursor-help ${message.is_read ? 'text-white' : 'text-gray-400'}`}
                                    title={message.is_read ? 'Read by you' : 'Received'}
                                  >
                                    {message.is_read ? '✓✓' : '✓'}
                                  </span>
                                )}
                              </div>
                            </div>
                            
                            {(failed || failure) && (
                              <p className="mt-1 text-xs text-red-600 text-right flex items-start justify-end gap-1">
                                <AlertCircle className="h-3.5 w-3.5 mt-px shrink-0" />
                                <span>Not delivered{failure ? `: ${failure}` : ''}</span>
                              </p>
                            )}

                            {/* Unread indicator for incoming messages */}
                            {!message.is_read && !isOutgoing && (
                              <div className="flex justify-start mt-1">
                                <span className="w-2 h-2 bg-blue-500 rounded-full"></span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
              {/* Invisible element for scroll targeting */}
              <div ref={messagesEndRef} />
            </div>
          )}
        </div>
      </div>

      {/* Message Input - Fixed at bottom */}
      <div className="flex-shrink-0 p-3 sm:p-4 border-t border-gray-200 bg-white">
        {!windowOpen ? (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex-1 flex items-start gap-2 text-sm">
              <Clock className="h-4 w-4 mt-0.5 shrink-0 text-amber-600" />
              <p className="text-gray-700">
                <b>24-hour window closed.</b>{' '}
                {lastIncoming
                  ? `${contact.name || 'The customer'} last messaged ${formatDuration(now - parseUtc(lastIncoming.created_date).getTime())} ago.`
                  : `${contact.name || 'The customer'} has never messaged you.`}{' '}
                Typed messages will not be delivered — send an approved template. Chat opens again when they reply.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowTemplateDialog(true)}
              disabled={sending}
              className="inline-flex items-center justify-center gap-2 px-4 py-3 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 font-medium shrink-0"
            >
              <FileText className="h-4 w-4" />
              Send template
            </button>
          </div>
        ) : (
        <>
        <div className="flex items-center space-x-2">
          <button
            type="button"
            onClick={() => setShowTemplateDialog(true)}
            disabled={sending}
            title="Send a template"
            aria-label="Send a template"
            className="p-3 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-50 shrink-0"
          >
            <FileText className="h-5 w-5" />
          </button>
          <input
            type="text"
            placeholder="Type a message..."
            value={messageText}
            onChange={(e) => setMessageText(e.target.value)}
            onKeyPress={handleKeyPress}
            disabled={sending}
            enterKeyHint="send"
            className="flex-1 min-w-0 p-3 text-base sm:text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent resize-none disabled:opacity-50"
          />
          <button
            onClick={handleSendMessage}
            disabled={!messageText.trim() || sending}
            className="px-4 py-3 bg-blue-500 text-white rounded-lg hover:bg-blue-600 disabled:opacity-50 font-medium shrink-0"
          >
            {sending ? 'Sending...' : 'Send'}
          </button>
        </div>
        <p className="text-xs text-gray-500 mt-2">
          {sending
            ? 'Sending message...'
            : `Chat window open for ${formatDuration(windowClosesAt - now)} more`}
          <span className="hidden sm:inline">{sending ? '' : ' · Press Enter to send'}</span>
        </p>
        </>
        )}
      </div>

      {showTemplateDialog && (
        <SendTemplateDialog
          contactName={contact.name}
          windowOpen={windowOpen}
          onClose={() => setShowTemplateDialog(false)}
          onSend={handleSendTemplate}
        />
      )}
    </div>
  );
}