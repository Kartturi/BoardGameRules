// CONCEPT: [Design Pattern] Typed API Contract (Frontend DTO Mirror)
// Mirroring the FastAPI Pydantic response and request schemas as readonly TypeScript types
// catches payload mismatches at compile time and keeps UI components from accidentally mutating
// server data in place.

export type AuthMode = "dev_local" | "google";
export type ManualSource = "manual_pdf" | "internet_api" | "ai_generated";
export type ManualStatus = "ready" | "superseded";
export type PendingPdfStatus = "pending" | "processing" | "completed" | "failed";
export type SavedEntryType = "full_rules" | "quick_recap" | "qa_answer";

export interface GoogleLoginRequest {
  readonly id_token: string;
}

export interface DevLoginRequest {
  readonly email?: string;
  readonly display_name?: string;
}

export interface ResolveRulesRequest {
  readonly game_title: string;
}

export interface QuickRecapRequest {
  readonly game_title: string;
  readonly top_k?: number;
}

export interface AskQuestionRequest {
  readonly game_title: string;
  readonly question: string;
  readonly top_k?: number;
}

export interface SaveUserEntryBody {
  readonly game_title: string;
  readonly entry_type: SavedEntryType;
  readonly prompt_or_heading: string;
  readonly content_markdown: string;
  readonly source: ManualSource;
}

export interface HealthResponse {
  readonly status: string;
}

export interface AuthConfigResponse {
  readonly auth_mode: AuthMode;
  readonly google_client_id: string | null;
}

export interface UserProfileResponse {
  readonly user_id: string;
  readonly email: string;
  readonly display_name: string;
  readonly is_admin: boolean;
  readonly created_at: string;
}

export interface AuthSessionResponse {
  readonly access_token: string;
  readonly token_type: string;
  readonly expires_in: number;
  readonly user: UserProfileResponse;
}

export interface GameSummaryResponse {
  readonly manual_id: string;
  readonly game_id: string;
  readonly game_title: string;
  readonly edition: string;
  readonly source: ManualSource;
  readonly is_verified: boolean;
  readonly cover_image_data_url?: string | null;
  readonly indexed_at: string;
}

export interface GameListResponse {
  readonly games: readonly GameSummaryResponse[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

export interface GameManualResponse {
  readonly manual_id: string;
  readonly game_id: string;
  readonly game_title: string;
  readonly source: ManualSource;
  readonly edition: string;
  readonly status: ManualStatus;
  readonly is_verified: boolean;
  readonly summary_markdown: string;
  readonly source_url_or_path: string | null;
  readonly bgg_id: number | null;
  readonly product_code: string | null;
  readonly cover_image_data_url?: string | null;
  readonly indexed_at: string;
}

export interface ResolvedRulesResponse {
  readonly manual: GameManualResponse;
  readonly from_cache: boolean;
}

export interface RuleSectionResponse {
  readonly chunk_id: string;
  readonly page_number: number | null;
  readonly section_title: string | null;
  readonly text: string;
}

export interface GameSectionsResponse {
  readonly game_id: string;
  readonly game_title: string;
  readonly source: ManualSource;
  readonly is_verified: boolean;
  readonly sections: readonly RuleSectionResponse[];
}

export interface QuickRecapResponse {
  readonly game_title: string;
  readonly goal: string;
  readonly setup_highlights: readonly string[];
  readonly turn_summary: readonly string[];
  readonly key_rules_to_remember: readonly string[];
  readonly is_grounded: boolean;
  readonly cited_chunk_ids: readonly string[];
  readonly markdown: string;
}

export interface RuleCitationResponse {
  readonly chunk_id: string;
  readonly game_id: string;
  readonly page_number: number | null;
  readonly section_title: string | null;
  readonly text: string;
}

export interface RuleAnswerResponse {
  readonly game_id: string;
  readonly question: string;
  readonly answer_markdown: string;
  readonly citations: readonly RuleCitationResponse[];
  readonly source: ManualSource;
  readonly found_in_rules: boolean;
  readonly is_verified: boolean;
}

export interface SavedUserEntryResponse {
  readonly entry_id: string;
  readonly game_id: string;
  readonly game_title: string;
  readonly entry_type: SavedEntryType;
  readonly prompt_or_heading: string;
  readonly content_markdown: string;
  readonly source: ManualSource;
  readonly created_at: string;
}

export interface UserHistoryListResponse {
  readonly entries: readonly SavedUserEntryResponse[];
}

export interface PendingPdfResponse {
  readonly pending_id: string;
  readonly file_key: string;
  readonly game_title: string;
  readonly edition: string;
  readonly status: PendingPdfStatus;
  readonly content_sha256: string | null;
  readonly error_message: string | null;
  readonly created_at: string;
  readonly processed_at: string | null;
}

export interface PendingPdfListResponse {
  readonly items: readonly PendingPdfResponse[];
}
