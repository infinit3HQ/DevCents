import { createContext, useContext } from "react";

export interface EncryptionContextType {
  isEnabled: boolean;
  isUnlocked: boolean;
  encryptValue: (plaintext: string) => Promise<string>;
  decryptValue: (ciphertext: string) => Promise<string>;
  setupEncryption: () => void;
  /**
   * Stores the unlocked key on this device so biometric unlock has something
   * to release. Returns false when the vault is locked (nothing to store).
   */
  persistKey: () => Promise<boolean>;
  /** Deletes the stored key if the app is locked; no-op while unlocked. */
  dropStoredKeyIfLocked: () => Promise<void>;
}

export const EncryptionContext = createContext<EncryptionContextType>({
  isEnabled: false,
  isUnlocked: false,
  encryptValue: async (v) => v,
  decryptValue: async (v) => v,
  setupEncryption: () => {},
  persistKey: async () => false,
  dropStoredKeyIfLocked: async () => {},
});

export const useEncryption = () => useContext(EncryptionContext);
