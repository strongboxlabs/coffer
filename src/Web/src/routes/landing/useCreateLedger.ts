import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

import { createLedger } from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { useMutation } from '@/lib/mutation';

/**
 * Creating an empty ledger from the hub: the dialog's open state, its three fields and the
 * mutation, so the desktop's dialog and the phone's sheet create one the same way. The reporting
 * currency is USD unless changed (ADR-0114 D7), the account editor's default too, and the default
 * categories are on. A success reads the ledger list again, resets the form, closes it and opens
 * the new ledger.
 */
export function useCreateLedger() {
    const queryClient = useQueryClient();
    const navigate = useNavigate();

    const [creating, setCreating] = useState(false);
    const [newName, setNewName] = useState('');
    const [seedCategories, setSeedCategories] = useState(true);
    const [currency, setCurrency] = useState('USD');

    const mutation = useMutation({
        mutationFn: (vars: { name: string; seed: boolean; currency: string }) =>
            createLedger(vars.name, vars.seed, vars.currency),
        onSuccess: async (ledger) => {
            await queryClient.invalidateQueries({ queryKey: ['ledgers'] });
            setCreating(false);
            setNewName('');
            setSeedCategories(true);
            setCurrency('USD');
            navigate({ to: '/ledgers/$ledgerId', params: { ledgerId: ledger.id } });
        },
    });

    function submit(event: FormEvent) {
        event.preventDefault();
        const name = newName.trim();
        if (name.length > 0 && !mutation.isPending) {
            mutation.mutate({ name, seed: seedCategories, currency });
        }
    }

    return {
        creating,
        open: () => setCreating(true),
        close: () => setCreating(false),
        newName,
        setNewName,
        seedCategories,
        setSeedCategories,
        currency,
        setCurrency,
        submit,
        submitDisabled: newName.trim().length === 0,
        isPending: mutation.isPending,
        error: mutation.error ? errorMessage(mutation.error, 'Could not create the ledger.') : null,
    };
}
