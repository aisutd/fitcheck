import { accountsAvailable } from '../../account/account';
import { getPrivacyClient } from './supabase';

export type ClosetVisibility = 'Private' | 'Friends Only' | 'Public';

// Share initialization so development remounts do not create multiple users.
let userPromise: Promise<string> | null = null;

export async function getUserId(): Promise<string> {
  // The logged-in account is checked every time, so switching accounts never shows someone else's settings.
  const { data, error } = await getPrivacyClient().auth.getSession();
  if (error) throw error;
  if (data.session) return data.session.user.id;
  if (accountsAvailable()) throw new Error('Log in to see your privacy settings.');
  if (!userPromise) {
    userPromise = (async () => {
      const supabase = getPrivacyClient();
      // Only builds without accounts use a temporary anonymous sign-in.
      const result = await supabase.auth.signInAnonymously();
      if (result.error) throw result.error;
      if (!result.data.user) throw new Error('Could not start a user session.');
      return result.data.user.id;
    })().catch(error => {
      userPromise = null;
      throw error;
    });
  }
  return userPromise;
}

export async function loadClosetVisibility(): Promise<ClosetVisibility> {
  const userId = await getUserId();
  const supabase = getPrivacyClient();
  const { data, error } = await supabase
    .from('privacy_settings')
    .select('closet_visibility')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return 'Private';
  const value = data.closet_visibility;
  if (value !== 'Private' && value !== 'Friends Only' && value !== 'Public') {
    throw new Error('The saved closet visibility is invalid.');
  }
  return value;
}

export async function saveClosetVisibility(value: ClosetVisibility): Promise<void> {
  const userId = await getUserId();
  const supabase = getPrivacyClient();
  const created = await supabase.from('privacy_settings').upsert({
    user_id: userId,
  }, { onConflict: 'user_id', ignoreDuplicates: true });
  if (created.error) throw created.error;
  const { error } = await supabase.from('privacy_settings')
    .update({ closet_visibility: value }).eq('user_id', userId)
    .select('user_id').single();
  if (error) throw error;
}

export function visibilityError(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    return String(error.message);
  }
  return 'Couldn’t reach your privacy settings. Check your connection and try again.';
}
