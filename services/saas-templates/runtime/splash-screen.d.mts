export interface SplashSettings {
  splashEnabled: boolean;
  splashImageUrl: string;
  splashBackgroundColor: string;
  splashImageFit: "cover" | "contain";
  splashDurationMs: number;
  splashTitle: string;
  splashSubtitle: string;
}

export function normalizeSplashSettings(config?: unknown): SplashSettings;
export function splashPreviewMarkup(config?: unknown): string;
export function splashMarkup(config?: unknown): string;
