import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { X, ShoppingBag } from 'lucide-react';
import { useShop } from '../context/ShopContext';
import { formatGhc } from '../lib/utils';

export const CartMenu: React.FC = () => {
  const { lastAdded, cartTotal, cartCount } = useShop();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const openedAtRef = useRef(0);

  useEffect(() => {
    if (!lastAdded) return;
    openedAtRef.current = Date.now();
    setClosing(false);
    setOpen(true);
  }, [lastAdded]);

  const close = () => {
    if (Date.now() - openedAtRef.current < 300) return;
    setClosing(true);
    window.setTimeout(() => setOpen(false), 200);
  };

  if (!lastAdded || !open) return null;

  const item = lastAdded;
  const itemTotal = item.product.price * item.quantity;

  const goToCheckout = () => {
    close();
    navigate('/customer/checkout');
  };

  return (
    <>
      <div
        aria-hidden
        onClick={close}
        className={`fixed inset-0 z-40 bg-black/30 backdrop-blur-[2px] transition-opacity duration-200 animate-cart-backdrop ${
          closing ? 'opacity-0' : 'opacity-100'
        }`}
      />
      <div
        role="dialog"
        aria-label="Added to cart"
        className={`fixed z-50 inset-x-0 bottom-0 sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-[380px] max-h-[85vh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-accent-tan/40 transition-all duration-200 animate-cart-drawer ${
          closing ? 'opacity-0 translate-y-4' : 'opacity-100 translate-y-0'
        }`}
      >
        <button
          onClick={close}
          aria-label="Close"
          className="absolute top-3 right-3 p-1.5 rounded-lg bg-black/5 hover:bg-black/10 transition-colors z-10"
        >
          <X className="w-4 h-4 text-text-light" />
        </button>

        <div className="p-5 space-y-4 pt-4">
          <div className="flex gap-3">
            <div className="w-16 h-16 rounded-xl overflow-hidden bg-accent-beige flex-shrink-0 animate-added-item">
              {item.product.image ? (
                <img
                  src={item.product.image}
                  alt={item.product.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  <ShoppingBag className="w-6 h-6 text-primary/40" />
                </div>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <Link
                to={`/product/${item.product.id}`}
                onClick={close}
                className="block text-sm font-semibold text-text leading-snug line-clamp-2 hover:text-primary transition-colors"
              >
                {item.product.name}
              </Link>
              <p className="text-xs text-text-light mt-1">
                Qty: {item.quantity}
              </p>
              <p className="text-sm font-bold text-primary mt-1">
                {formatGhc(itemTotal)}
              </p>
            </div>
          </div>

          <div className="border-t border-dashed border-accent-tan/50 pt-4 flex items-center justify-between">
            <span className="text-sm text-text-light">
              Cart total ({cartCount} {cartCount === 1 ? 'item' : 'items'})
            </span>
            <span className="text-lg font-bold text-text">{formatGhc(cartTotal)}</span>
          </div>

          <button
            onClick={goToCheckout}
            className="w-full bg-primary hover:bg-primary-light text-white py-3 rounded-xl text-sm font-semibold transition-colors"
          >
            Checkout
          </button>
        </div>
      </div>
    </>
  );
};