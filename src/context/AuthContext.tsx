import React, { createContext, useContext, useState, useEffect } from 'react';
import { User } from '../types/marketplace';
import { auth, signOutUser } from '../firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { useAuth as useClerkAuth, useClerk, useUser } from '@clerk/react';
import { safeFetchJson } from '../lib/fetch';

interface AuthContextType {
  user: User | null;
  business: any | null;
  driver: any | null;
  admin: any | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  loginVendor: (businessName: string, email: string) => Promise<void>;
  logout: () => Promise<void>;
  verifyVendorSession: () => Promise<boolean>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

const getApprovedBusiness = async (businessName: string, email: string) => {
  const result = await safeFetchJson<any>('/api/vendor/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName, email }),
    parseErrorMessage:
      'NKAY vendor login service is unavailable right now. Please try again in a minute or refresh the page.',
  });

  if (!result.success) {
    throw new Error(result.parseError || 'Vendor login failed: could not read response from NKAY servers.');
  }
  const data = result.data;

  if (!result.response.ok || !data.success) {
    const status = data.status;
    if (status === 'Suspended') {
      throw new Error('Store Suspended. Please contact NKAY support.');
    }
    if (status === 'Pending') {
      throw new Error('Your vendor account is waiting for admin approval.');
    }
    if (status === 'Rejected') {
      throw new Error('Your vendor account has been rejected by NKAY.');
    }
    throw new Error(data.error || 'NKAY vendor services are unavailable. Please try again.');
  }

  const registration = data.registration;
  const token: string = data.token;

  localStorage.setItem('vendorToken', token);

  return {
    firebaseUid: null,
    role: 'business',
    createdAt: new Date().toISOString(),
    id: registration.id,
    email: registration.email || email,
    name: registration.businessName,
    phone: registration.phone || '',
    category: registration.businessCategory,
    city: registration.city,
    region: registration.region,
    description: registration.description,
    status: 'live',
    verificationStatus: 'approved',
    vendorToken: token,
  };
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [business, setBusiness] = useState<any | null>(() => {
    try {
      const stored = localStorage.getItem('vendorSession');
      if (!stored) return null;
      const parsed = JSON.parse(stored);
      if (!parsed.vendorToken) return null;
      return parsed;
    } catch {
      return null;
    }
  });
  const [driver, setDriver] = useState<any | null>(null);
  const [admin, setAdmin] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Customer accounts are managed by Clerk. The Clerk session is mirrored
  // into `user` (role 'customer') so the rest of the app keeps working.
  const { isLoaded: clerkLoaded, isSignedIn } = useClerkAuth();
  const { user: clerkUser } = useUser();
  const { signOut: clerkSignOut } = useClerk();

  useEffect(() => {
    if (!clerkLoaded) return;

    if (isSignedIn && clerkUser) {
      const email =
        clerkUser.primaryEmailAddress?.emailAddress ||
        clerkUser.emailAddresses?.[0]?.emailAddress ||
        '';
      const name =
        clerkUser.fullName ||
        [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(' ') ||
        email.split('@')[0] ||
        'Customer';
      const customer: User = {
        id: clerkUser.id,
        name,
        email,
        phone: '',
        role: 'customer',
        avatar: clerkUser.imageUrl,
        createdAt: clerkUser.createdAt ? new Date(clerkUser.createdAt) : new Date(),
      };
      setUser(customer);
      try {
        localStorage.setItem('user', JSON.stringify(customer));
        localStorage.setItem('userRole', 'customer');
      } catch {
        /* storage unavailable */
      }
      return;
    }

    if (!isSignedIn) {
      setUser(null);
      try {
        // Only drop the stored customer record; a vendor session stored under
        // 'user'/'userRole' must survive a Clerk sign-out.
        if (localStorage.getItem('userRole') === 'customer') {
          localStorage.removeItem('user');
          localStorage.removeItem('userRole');
        }
      } catch {
        /* storage unavailable */
      }
    }
  }, [clerkLoaded, isSignedIn, clerkUser]);

  const verifyVendorSession = async () => {
    const token = localStorage.getItem('vendorToken');
    if (!token) {
      setBusiness(null);
      localStorage.removeItem('vendorSession');
      return false;
    }
    try {
      const result = await safeFetchJson<any>('/api/vendor/session', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!result.success || !result.response.ok) {
        localStorage.removeItem('vendorToken');
        localStorage.removeItem('vendorSession');
        setBusiness(null);
        return false;
      }
      const { data } = result;
      if (!data.success) {
        localStorage.removeItem('vendorToken');
        localStorage.removeItem('vendorSession');
        setBusiness(null);
        return false;
      }
      const registration = data.registration;
      const verifiedBusiness = {
        firebaseUid: null,
        role: 'business',
        id: registration.id,
        email: registration.email,
        name: registration.businessName,
        phone: registration.phone || '',
        category: registration.businessCategory,
        city: registration.city || '',
        region: registration.region || '',
        description: registration.description || '',
        status: 'live',
        verificationStatus: 'approved',
        vendorToken: token,
      };
      setBusiness(verifiedBusiness);
      localStorage.setItem('vendorSession', JSON.stringify(verifiedBusiness));
      return true;
    } catch {
      localStorage.removeItem('vendorToken');
      localStorage.removeItem('vendorSession');
      setBusiness(null);
      return false;
    }
  };

  // Listen to Firebase auth state changes (legacy sessions only — customer
  // sign-in now goes through Clerk).
  useEffect(() => {
    const verifySession = async () => {
      const storedVendor = localStorage.getItem('vendorSession');
      const vendorToken = localStorage.getItem('vendorToken');

      if (vendorToken) {
        await verifyVendorSession();
      } else if (!storedVendor) {
        setBusiness(null);
      }
      setIsLoading(false);
    };

    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      if (firebaseUser) {
        const storedUser = localStorage.getItem('user');
        const storedRole = localStorage.getItem('userRole');

        if (storedUser && storedRole) {
          const parsedUser = JSON.parse(storedUser);

          if (storedRole === 'customer') {
            setUser(parsedUser);
          } else if (storedRole === 'business') {
            setBusiness(parsedUser);
          } else if (storedRole === 'driver') {
            setDriver(parsedUser);
          } else if (storedRole === 'admin') {
            setAdmin(parsedUser);
          }
        }
      }
      verifySession();
    });

    return () => unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loginVendor = async (businessName: string, email: string) => {
    const userData = await getApprovedBusiness(businessName, email);
    setBusiness(userData);
    localStorage.setItem('user', JSON.stringify(userData));
    localStorage.setItem('userRole', 'business');
    localStorage.setItem('vendorSession', JSON.stringify(userData));
    localStorage.setItem('vendorToken', userData.vendorToken || '');
  };

  const logout = async () => {
    try {
      await clerkSignOut();
      await signOutUser();
    } catch (error) {
      console.error('Logout error:', error);
    } finally {
      setUser(null);
      setBusiness(null);
      setDriver(null);
      setAdmin(null);
      localStorage.removeItem('user');
      localStorage.removeItem('userRole');
      localStorage.removeItem('vendorSession');
      localStorage.removeItem('vendorToken');
    }
  };

  const isAuthenticated = !!user || !!business || !!driver || !!admin;

  return (
    <AuthContext.Provider value={{ user, business, driver, admin, isAuthenticated, isLoading: isLoading || !clerkLoaded, loginVendor, logout, verifyVendorSession }}>
      {children}
    </AuthContext.Provider>
  );
};
