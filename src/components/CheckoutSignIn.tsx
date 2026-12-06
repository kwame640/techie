import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { LockKeyhole } from 'lucide-react';
import { useShop } from '../context/ShopContext';
import { useAuth } from '../context/AuthContext';

export const CheckoutSignInModal: React.FC = () => {
  const { pendingCheckout, clearPendingCheckout } = useShop();
  const { user } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!pendingCheckout || !user) return;
    const target = pendingCheckout || '/customer/checkout';
    clearPendingCheckout();
    navigate(target, { replace: true });
  }, [pendingCheckout, user, clearPendingCheckout, navigate]);

  // Clerk owns customer sign-in (see /login); this modal only forwards an
  // already-signed-in customer to the pending checkout destination.
  if (!pendingCheckout || !user) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" />
      <div className="relative w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl p-6 sm:p-8 text-center">
        <div className="w-12 h-12 rounded-2xl bg-[#f5ebe5] text-[#6f3d27] flex items-center justify-center mx-auto mb-4">
          <LockKeyhole className="w-6 h-6" />
        </div>
        <h2 className="text-xl font-bold text-[#2d211b]">Taking you to checkout…</h2>
        <p className="text-sm text-[#927f74] mt-1.5">Signed in as {user.email}</p>
      </div>
    </div>
  );
};
