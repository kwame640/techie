// Clerk publishable key for the storefront. Set VITE_CLERK_PUBLISHABLE_KEY
// in .env (pk_test_... for development, pk_live_... for production).
export const clerkPublishableKey: string | undefined =
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
