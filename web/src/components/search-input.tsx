import { TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';

export function SearchInput({ value, onChange, placeholder = 'Пошук…' }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <TextInput
      value={value}
      onChange={(e) => onChange(e.currentTarget.value)}
      placeholder={placeholder}
      leftSection={<IconSearch size={16} />}
      w={{ base: '100%', sm: 320 }}
    />
  );
}
