const REANIMATED = /[\\/]react-native-reanimated[\\/](src|lib)([\\/]|$)/

module.exports = (request, options) =>
  options.defaultResolver(
    request,
    REANIMATED.test(options.basedir) && request.endsWith("/initializers")
      ? { ...options, extensions: options.extensions.filter(name => !name.includes("native")) }
      : options,
  )
