import { SymbolView } from 'expo-symbols';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { useAuth } from '@/context/auth-context';
import { isSupabaseConfigured } from '@/lib/supabase';
import { createThemedStyles } from '@/context/theme-context';

export function LoginScreen() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { signIn, enterDemoMode } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleLogin = async () => {
    setErrorMessage(null);
    setSubmitting(true);
    try {
      const { error } = await signIn(email, password);
      if (error) {
        setErrorMessage(error);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        contentContainerStyle={[
          styles.container,
          {
            paddingTop: insets.top + 36,
            paddingBottom: insets.bottom + 32,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        {/* Brand Header */}
        <View style={styles.brandBlock}>
          <View style={styles.logoBadge}>
            <SymbolView
              name={{ ios: 'bolt.heart.fill', android: 'monitor_heart', web: 'monitor_heart' }}
              size={28}
              tintColor={FitnessColors.recoveryGreen}
            />
          </View>
          <Text style={styles.kicker}>PERSÖNLICHE FITNESS-APP</Text>
          <Text style={styles.title}>MY PERFORMANCE</Text>
          <Text style={styles.subtitle}>
            Melde dich mit deinem Supabase-Konto an, um deine echten Gesundheitsdaten deiner
            Amazfit Balance 2 zu sehen.
          </Text>
        </View>

        {/* Configuration Warning if .env key is still placeholder */}
        {!isSupabaseConfigured && (
          <View style={styles.warningBox}>
            <Text style={styles.warningTitle}>Supabase-Key fehlt</Text>
            <Text style={styles.warningText}>
              Bitte trage deinen Publishable Key in my-performance/.env ein und starte Expo mit
              &quot;npx expo start --clear&quot; neu.
            </Text>
          </View>
        )}

        {/* Login Card */}
        <View style={styles.card}>
          <Text style={styles.cardHeader}>ANMELDUNG</Text>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>E-Mail</Text>
            <TextInput
              value={email}
              onChangeText={setEmail}
              placeholder="name@beispiel.de"
              placeholderTextColor={FitnessColors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="emailAddress"
              returnKeyType="next"
              editable={!submitting}
              style={styles.input}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Passwort</Text>
            <TextInput
              value={password}
              onChangeText={setPassword}
              placeholder="Dein Passwort"
              placeholderTextColor={FitnessColors.textMuted}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="password"
              returnKeyType="done"
              onSubmitEditing={handleLogin}
              editable={!submitting}
              style={styles.input}
            />
          </View>

          {errorMessage && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          )}

          <Pressable
            onPress={handleLogin}
            disabled={submitting}
            style={({ pressed }) => [
              styles.loginButton,
              (pressed || submitting) && styles.buttonPressed,
            ]}>
            {submitting ? (
              <ActivityIndicator color={FitnessColors.background} size="small" />
            ) : (
              <Text style={styles.loginButtonText}>Anmelden</Text>
            )}
          </Pressable>
        </View>

        {/* Optional Demo Preview Mode */}
        <View style={styles.footerBlock}>
          <Pressable
            onPress={enterDemoMode}
            disabled={submitting}
            style={({ pressed }) => [styles.demoButton, pressed && styles.buttonPressed]}>
            <Text style={styles.demoButtonText}>Ohne Login im Demo-Modus ansehen</Text>
          </Pressable>
          <Text style={styles.securityNote}>
            Geschützt durch Supabase Auth & Row Level Security (nur eigene Daten sichtbar).
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  root: {
    flex: 1,
    backgroundColor: FitnessColors.background,
  },
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 22,
    gap: FitnessSpacing.xl,
    maxWidth: 460,
    width: '100%',
    alignSelf: 'center',
  },
  brandBlock: {
    alignItems: 'center',
    gap: 8,
  },
  logoBadge: {
    width: 60,
    height: 60,
    borderRadius: FitnessRadius.lg,
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  kicker: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.5,
    color: FitnessColors.recoveryGreen,
  },
  title: {
    fontSize: 28,
    fontWeight: '900',
    letterSpacing: 0.8,
    color: FitnessColors.textPrimary,
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 20,
    color: FitnessColors.textSecondary,
    textAlign: 'center',
    maxWidth: 320,
  },
  warningBox: {
    backgroundColor: FitnessColors.recoveryYellowSoft,
    borderWidth: 1,
    borderColor: 'rgba(245, 183, 49, 0.35)',
    borderRadius: FitnessRadius.lg,
    padding: FitnessSpacing.lg,
    gap: 4,
  },
  warningTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.recoveryYellow,
  },
  warningText: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textPrimary,
  },
  card: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: FitnessSpacing.xl,
    gap: FitnessSpacing.lg,
  },
  cardHeader: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.4,
    color: FitnessColors.textSecondary,
  },
  fieldGroup: {
    gap: 6,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  input: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.borderStrong,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 15,
    color: FitnessColors.textPrimary,
  },
  errorBox: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 94, 0.35)',
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  errorText: {
    fontSize: 13,
    lineHeight: 18,
    color: FitnessColors.recoveryRed,
    fontWeight: '600',
  },
  loginButton: {
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.md,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  loginButtonText: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.background,
    letterSpacing: 0.3,
  },
  buttonPressed: {
    opacity: 0.8,
  },
  footerBlock: {
    alignItems: 'center',
    gap: 12,
  },
  demoButton: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
  },
  demoButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  securityNote: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textMuted,
    textAlign: 'center',
    maxWidth: 300,
  },
}));
