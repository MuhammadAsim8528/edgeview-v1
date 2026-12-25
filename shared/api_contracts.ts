export type V1ProviderId = 'serper' | 'hunter' | 'nvidia' | 'groq';
export type PrimaryAiProvider = 'NVIDIA' | 'GROQ';

export interface PublicV1Settings {
  serper_api_key: '';
  hunter_api_key: '';
  nvidia_api_key: '';
  groq_api_key: '';
  serper_enabled: boolean;
  hunter_enabled: boolean;
  nvidia_enabled: boolean;
  groq_enabled: boolean;
  nvidia_model: string;
  nvidia_fallback_model: string;
  nvidia_base_url: string;
  nvidia_reasoning_mode: 'INSTRUCT' | 'THINKING';
  nvidia_temperature: number;
  nvidia_max_tokens: number;
  groq_model: string;
  groq_fallback_model: string;
  groq_temperature: number;
  groq_max_tokens: number;
  primary_ai_provider: PrimaryAiProvider;
  api_timeout_seconds: number;
  has_serper_key: boolean;
  has_hunter_key: boolean;
  has_nvidia_key: boolean;
  has_groq_key: boolean;
  has_ai_key: boolean;
}

export interface ApiErrorBody {
  success?: false;
  code?: string;
  error?: string;
  message?: string;
  recoverable?: boolean;
  remediation?: string;
}
