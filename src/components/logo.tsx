interface LogoProps {
  height: number;
}

/** The PayMe logo: white wordmark on the dark theme, black on the light one. */
export function Logo({ height }: LogoProps): React.JSX.Element {
  return (
    <picture className="logo">
      <source srcSet="/payme-logo-light.svg" media="(prefers-color-scheme: light)" />
      <img src="/payme-logo-dark.svg" alt="PayMe" height={height} />
    </picture>
  );
}
