'use client';

import { Center, Loader } from '@mantine/core';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useAuth } from '@/components/auth-provider';

export default function HomePage() {
  const { user } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (user) router.replace(user.role === 'driver' ? '/trips' : '/dashboard');
  }, [user, router]);

  return (
    <Center py="xl">
      <Loader />
    </Center>
  );
}
