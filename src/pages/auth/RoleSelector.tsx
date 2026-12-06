import { useNavigate } from 'react-router-dom';
import { Store, ShoppingBag, Truck } from 'lucide-react';
import { useState } from 'react';
import logoImage from '../../images/nkay.png';

export const RoleSelector = () => {
  const navigate = useNavigate();
  const [showCustomerOptions, setShowCustomerOptions] = useState(false);

  const handleCustomerSignIn = () => {
    navigate('/login');
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="max-w-4xl w-full">
        <div className="text-center mb-12">
          <img src={logoImage} alt="NKAY" className="h-16 w-auto mx-auto mb-2" />
          <p className="text-text-light text-lg">Choose how you want to use NKAY</p>
        </div>

        {showCustomerOptions ? (
          <div className="max-w-md mx-auto bg-white rounded-2xl p-8 shadow-card">
            <div className="text-center mb-6">
              <button
                onClick={() => setShowCustomerOptions(false)}
                className="text-gray-500 hover:text-gray-700 font-semibold"
              >
                ← Back
              </button>
              <h3 className="text-2xl font-semibold mt-4 mb-2">Sign in as Customer</h3>
            </div>

            <button
              onClick={handleCustomerSignIn}
              className="w-full bg-primary text-white py-3 rounded-lg font-medium hover:bg-primary/90 transition"
            >
              Continue to sign in
            </button>
            <p className="text-xs text-text-light text-center mt-4">
              Sign in with email, Google, or create a new account.
            </p>
          </div>
        ) : (
          <div className="grid md:grid-cols-3 gap-6">
            <div 
              onClick={() => setShowCustomerOptions(true)}
              className="bg-white rounded-2xl p-8 shadow-card hover:shadow-soft transition cursor-pointer text-center"
            >
              <div className="p-4 bg-accent-beige rounded-full w-16 h-16 flex items-center justify-center mx-auto mb-4">
                <ShoppingBag className="w-8 h-8 text-primary" />
              </div>
              <h3 className="text-xl font-semibold mb-2">Customer</h3>
              <p className="text-sm text-text-light">Shop from businesses and get deliveries</p>
            </div>

          <div 
            onClick={() => navigate('/business/register')}
            className="bg-white rounded-2xl p-8 shadow-card hover:shadow-soft transition cursor-pointer text-center"
          >
            <div className="p-4 bg-accent-beige rounded-full w-16 h-16 flex items-center justify-center mx-auto mb-4">
              <Store className="w-8 h-8 text-primary" />
            </div>
            <h3 className="text-xl font-semibold mb-2">Business Owner</h3>
            <p className="text-sm text-text-light">Sell products and grow your business</p>
          </div>

          <div 
            onClick={() => navigate('/login')}
            className="bg-white rounded-2xl p-8 shadow-card hover:shadow-soft transition cursor-pointer text-center"
          >
            <div className="p-4 bg-accent-beige rounded-full w-16 h-16 flex items-center justify-center mx-auto mb-4">
              <Truck className="w-8 h-8 text-primary" />
            </div>
            <h3 className="text-xl font-semibold mb-2">Delivery Driver</h3>
            <p className="text-sm text-text-light">Earn money delivering orders</p>
          </div>
          </div>
        )}
      </div>
    </div>
  );
};
