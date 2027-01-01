import { useMutation } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { ROUTES } from '../app/route-paths.js';
import { useAuthApi, useSetSession } from '../auth/session.tsx';
import { useForgetDevice } from '../install/forget-device.js';

/** Sign out, from the account menu and from the You page. */
export function useSignOut(): () => void {
  const api = useAuthApi();
  const setSession = useSetSession();
  const navigate = useNavigate();
  const forgetDevice = useForgetDevice();

  const signOut = useMutation({
    mutationFn: () => api.signOut(),
    // Settled, not success: a sign-out the server did not hear about still has
    // to clear this browser, or a failed request leaves the session on screen.
    onSettled: () => {
      forgetDevice();
      setSession(null);
      void navigate(ROUTES.signIn, { replace: true });
    },
  });

  return () => {
    signOut.mutate();
  };
}
