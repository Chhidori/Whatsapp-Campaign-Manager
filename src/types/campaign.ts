export interface Campaign {
  id: string;
  name: string;
  description?: string;
  template_name: string;
  template_language: string;
  scheduled_at?: string;
  status: 'draft' | 'queued' | 'running' | 'paused' | 'done';
  prompt_id?: string;
  auto_reply?: boolean;
  created_date: string;
  updated_date: string;
  /** Delivery results, added by /api/campaigns/list */
  stats?: {
    total: number;
    accepted: number;
    delivered: number;
    read: number;
    failed: number;
    replied: number;
  } | null;
}

export interface Contact {
  id?: string;
  lead_id?: string;
  name?: string;
  phone_number: string;
  custom_fields?: Record<string, string>;
  created_date?: string;
}

// WhatsApp Contact from wa_contacts table
export interface WAContact {
  name: string;
  lead_id: string;
  lead_status?: string;
  /** Customer's WhatsApp number from wa_contacts, e.g. 918838143392 */
  phone_number?: string;
}

// Message History from wa_message_history table
export interface MessageHistory {
  id: string;
  message_id?: string;
  from_number: string;
  to_number: string;
  message_text: string;
  message_type: 'Outgoing' | 'Incoming';
  status: 'sent' | 'delivered' | 'read' | 'failed';
  lead_id: string;
  is_read: boolean;
  created_date: string;
  /** Template header image for image-header campaign messages (added by /api/messages/[leadId]) */
  header_image_url?: string;
  campaign_id?: string;
}

// Extended contact with message history
export interface ContactWithHistory extends WAContact {
  last_message?: MessageHistory;
  unread_count?: number;
}

export interface CreateCampaignData {
  name: string;
  description?: string;
  template_name: string;
  template_language: string;
  scheduled_at: string;
  prompt_id?: string;
  auto_reply?: boolean;
}

export interface ImportContact {
  name?: string;
  phone_number: string;
  custom_fields?: Record<string, string>;
}

// Template Parameter Mapping Types
export interface TemplateParameter {
  placeholder: string; // e.g., "{{1}}" or "{{client_name}}"
  parameter_name: string; // e.g., "client_name"
  type: 'text'; // Currently only text supported
}

export interface ParameterMapping {
  placeholder: string; // e.g., "{{1}}" or "{{client_name}}"
  parameter_name: string; // e.g., "client_name"
  mapped_field: string; // e.g., "name", "phone_number", or custom field name
  type: 'text';
}

export interface TemplateParamValue {
  type: 'text';
  parameter_name: string;
  text: string;
}

// Lead Status Configuration Types
export interface LeadStatusOption {
  value: string;
  label: string;
  order: number;
}

export interface LeadStatusConfig {
  type: 'select';
  options: LeadStatusOption[];
  default_value: string;
  required: boolean;
  allow_custom: boolean;
}

export interface FieldConfigurations {
  lead_status: LeadStatusConfig;
}

export interface CustomSettings {
  field_configurations: FieldConfigurations;
}

export interface UserSchemaInfo {
  username: string;
  schema_name: string;
  custom_settings?: CustomSettings;
}