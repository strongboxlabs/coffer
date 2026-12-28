import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

import { performLogout } from '@/lib/auth';
import { clearLastLedgerId } from '@/lib/lastLedger';
import { clearLaunchRegister } from '@/lib/launchRegister';
import { useMutation } from '@/lib/mutation';

/**
 * Sign out: end the session, then forget everything the browser held for it (the launch
 * register, every cached read, the last ledger) and return to the sign-in page, whether
 * or not the server answered. Shared by the rail's footer and the phone's Go-to sheet.
 */
export function useSignOut() {
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    return useMutation({
        mutationFn: performLogout,
        onSettled: () => {
            clearLaunchRegister();
            queryClient.clear();
            clearLastLedgerId();
            navigate({ to: '/login', replace: true });
        },
    });
}
