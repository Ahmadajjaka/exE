import React from 'react';
import { BarcodeScanner } from './BarcodeScanner';

interface BarcodeScannerModalProps {
  title?: string;
  subtitle?: string;
  onDetected: (code: string) => void;
  onClose: () => void;
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  title,
  subtitle,
  onDetected,
  onClose,
}) => {
  return (
    <BarcodeScanner
      open={true}
      enableGlobalUsb={false}
      showTriggerButton={false}
      title={title}
      subtitle={subtitle}
      onDetected={(code) => onDetected(code)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    />
  );
};
