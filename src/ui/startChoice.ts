/** How the rider entered the app from the intro page: `/?start=camera` or `/?start=demo`. */
export type StartChoice = 'camera' | 'demo';

export const INTRO_PATH = '/design/intro/';

export function startChoiceFrom(search: string): StartChoice | null {
  const value = new URLSearchParams(search).get('start');
  return value === 'camera' || value === 'demo' ? value : null;
}

/** The intro shows once per browser session, unless the URL already says how to start. */
export function shouldShowIntro(search: string, enteredThisSession: boolean): boolean {
  return startChoiceFrom(search) === null && !enteredThisSession;
}

/** The camera to use for a start choice, given the one saved in settings. */
export function cameraForStart(choice: StartChoice, savedId: string | null, demoId: string): string | null {
  if (choice === 'demo') return demoId;
  return savedId === demoId ? null : savedId;
}
