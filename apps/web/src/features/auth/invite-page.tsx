import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate, useParams } from 'react-router';
import { registerWithInviteSchema } from '@gvs/shared';
import type { RegisterWithInviteInput } from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { TextField } from '@/components/ui/field';
import { useRegister } from '@/lib/auth';
import { ApiError } from '@/lib/api';
import { AuthShell } from './auth-shell';

/** Registration is invite-only: /invite/:code (link) or /invite (enter a code). */
export function InvitePage() {
  const { code = '' } = useParams();
  const register = useRegister();
  const navigate = useNavigate();
  const form = useForm<RegisterWithInviteInput>({
    resolver: zodResolver(registerWithInviteSchema),
    defaultValues: { code, name: '', email: '', password: '' },
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await register.mutateAsync(values);
      navigate('/', { replace: true });
    } catch (e) {
      if (e instanceof ApiError) {
        for (const [path, message] of Object.entries(e.fieldErrors())) {
          form.setError(path as keyof RegisterWithInviteInput, { message });
        }
      }
    }
  });

  return (
    <AuthShell
      title="Create your account"
      subtitle="You need an invite from the owner of this app."
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {register.error && <Alert tone="danger">{register.error.message}</Alert>}
        {!code && (
          <TextField
            label="Invite code"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            error={errors.code?.message}
            {...form.register('code')}
          />
        )}
        {code && errors.code && <Alert tone="danger">This invite link is not valid.</Alert>}
        <TextField
          label="Your name"
          autoComplete="name"
          error={errors.name?.message}
          {...form.register('name')}
        />
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          error={errors.email?.message}
          {...form.register('email')}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="new-password"
          hint="At least 10 characters. A short sentence works well."
          error={errors.password?.message}
          {...form.register('password')}
        />
        <Button type="submit" size="lg" className="w-full" loading={register.isPending}>
          Create account
        </Button>
        <p className="text-center text-sm text-muted">
          Already registered?{' '}
          <Link to="/login" className="font-medium text-accent underline-offset-4 hover:underline">
            Sign in
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
