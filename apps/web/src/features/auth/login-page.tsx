import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useLocation, useNavigate } from 'react-router';
import { loginSchema } from '@gvs/shared';
import type { LoginInput } from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { TextField } from '@/components/ui/field';
import { useLogin } from '@/lib/auth';
import { ApiError } from '@/lib/api';
import { AuthShell } from './auth-shell';

export function LoginPage() {
  const login = useLogin();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';
  const form = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = form.handleSubmit(async (values: LoginInput) => {
    try {
      await login.mutateAsync(values);
      navigate(from, { replace: true });
    } catch {
      // The error is shown from the mutation state below.
    }
  });

  const error =
    login.error instanceof ApiError && login.error.status === 401
      ? 'Email or password is incorrect.'
      : login.error?.message;

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to continue learning.">
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {error && <Alert tone="danger">{error}</Alert>}
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          error={form.formState.errors.email?.message}
          {...form.register('email')}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          error={form.formState.errors.password?.message}
          {...form.register('password')}
        />
        <Button type="submit" size="lg" className="w-full" loading={login.isPending}>
          Sign in
        </Button>
        <p className="text-center text-sm text-muted">
          Got an invite?{' '}
          <Link to="/invite" className="font-medium text-accent underline-offset-4 hover:underline">
            Create your account
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
