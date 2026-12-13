import { createDocument } from 'zod-openapi';
import { z } from 'zod';
import {
  changePasswordSchema,
  createInviteSchema,
  createdInviteSchema,
  inviteCheckSchema,
  inviteCodeSchema,
  inviteSchema,
  loginSchema,
  meSchema,
  problemSchema,
  registerWithInviteSchema,
  sessionInfoSchema,
  updateUserSettingsSchema,
  userSettingsSchema,
} from '@gvs/shared';

const json = <T extends z.ZodType>(schema: T) => ({ content: { 'application/json': { schema } } });
const problem = { description: 'Error (RFC 9457 problem details)', ...json(problemSchema) };
const noContent = { description: 'No content' };
const cookieAuth = [{ cookieAuth: [] }];

/** OpenAPI 3.1 document generated from the shared Zod schemas (ADR-006). */
export function buildOpenApiDocument(appName: string) {
  return createDocument({
    openapi: '3.1.0',
    info: { title: `${appName} API`, version: '0.1.0' },
    components: {
      securitySchemes: {
        cookieAuth: { type: 'apiKey', in: 'cookie', name: 'better-auth.session_token' },
      },
    },
    paths: {
      '/api/health': {
        get: { summary: 'Liveness', responses: { '200': { description: 'OK' } } },
      },
      '/api/health/ready': {
        get: {
          summary: 'Readiness (database reachable)',
          responses: { '200': { description: 'Ready' }, '503': { description: 'Unavailable' } },
        },
      },
      '/api/session': {
        post: {
          summary: 'Sign in. Sets an HttpOnly session cookie; the token is never in the body.',
          requestBody: json(loginSchema),
          responses: { '200': { description: 'Signed in', ...json(meSchema) }, '401': problem },
        },
      },
      '/api/auth/sign-out': {
        post: {
          summary: 'Sign out (Better Auth)',
          responses: { '200': { description: 'Signed out' } },
        },
      },
      '/api/invites/check': {
        post: {
          summary: 'Check whether an invite code is valid',
          requestBody: json(z.object({ code: inviteCodeSchema })),
          responses: { '200': { description: 'Result', ...json(inviteCheckSchema) } },
        },
      },
      '/api/invites/redeem': {
        post: {
          summary: 'Register with a single-use invite code',
          requestBody: json(registerWithInviteSchema),
          responses: { '201': { description: 'Registered and signed in' }, '400': problem },
        },
      },
      '/api/admin/invites': {
        get: {
          summary: 'List invites (admin)',
          security: cookieAuth,
          responses: {
            '200': { description: 'Invites', ...json(z.array(inviteSchema)) },
            '403': problem,
          },
        },
        post: {
          summary: 'Create an invite (admin). The code is shown only once.',
          security: cookieAuth,
          requestBody: json(createInviteSchema),
          responses: {
            '201': { description: 'Created', ...json(createdInviteSchema) },
            '403': problem,
          },
        },
      },
      '/api/admin/invites/{id}': {
        delete: {
          summary: 'Revoke an unused invite (admin)',
          security: cookieAuth,
          requestParams: { path: z.object({ id: z.uuid() }) },
          responses: { '204': noContent, '404': problem },
        },
      },
      '/api/me': {
        get: {
          summary: 'Current user',
          security: cookieAuth,
          responses: { '200': { description: 'Me', ...json(meSchema) }, '401': problem },
        },
        delete: {
          summary: 'Delete my account and all my data',
          security: cookieAuth,
          requestBody: json(z.object({ password: z.string() })),
          responses: { '204': noContent, '403': problem, '409': problem },
        },
      },
      '/api/me/settings': {
        get: {
          summary: 'My settings',
          security: cookieAuth,
          responses: { '200': { description: 'Settings', ...json(userSettingsSchema) } },
        },
        patch: {
          summary: 'Update my settings',
          security: cookieAuth,
          requestBody: json(updateUserSettingsSchema),
          responses: {
            '200': { description: 'Settings', ...json(userSettingsSchema) },
            '400': problem,
          },
        },
      },
      '/api/me/sessions': {
        get: {
          summary: 'My active sessions',
          security: cookieAuth,
          responses: { '200': { description: 'Sessions', ...json(z.array(sessionInfoSchema)) } },
        },
      },
      '/api/me/sessions/{id}': {
        delete: {
          summary: 'Revoke one of my sessions',
          security: cookieAuth,
          requestParams: { path: z.object({ id: z.string() }) },
          responses: { '204': noContent, '404': problem },
        },
      },
      '/api/me/sessions/revoke-all': {
        post: {
          summary: 'Sign out everywhere',
          security: cookieAuth,
          requestBody: json(z.object({ keepCurrent: z.boolean().optional() })),
          responses: { '200': { description: 'Number of sessions revoked' } },
        },
      },
      '/api/me/password': {
        post: {
          summary: 'Change my password',
          security: cookieAuth,
          requestBody: json(changePasswordSchema),
          responses: { '204': noContent, '400': problem },
        },
      },
    },
  });
}
