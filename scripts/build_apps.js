const path = require('path')
const yaml = require('yaml')
const fs = require('fs-extra')

const publicDir = path.join(__dirname, '..', 'public')
const distDir = path.join(__dirname, '..', 'dist')

function convertV4toV2(template) {
    const metadata = template.caproverOneClickApp
    const legacy = {
        ...template,
        captainVersion: 2,
        dockerCompose: { services: {} },
        variables: metadata.variables,
        instructions: metadata.instructions,
        displayName: metadata.displayName,
        isOfficial: metadata.isOfficial,
        description: metadata.description,
        documentation: metadata.documentation,
    }
    delete legacy.services
    delete legacy.caproverOneClickApp

    for (const [name, service] of Object.entries(template.services)) {
        const legacyService = { ...service }
        const extra = service.caproverExtra

        if (extra) {
            if (extra.containerHttpPort) {
                legacyService.containerHttpPort = extra.containerHttpPort
            }
            if (extra.dockerfileLines) {
                legacyService.dockerfileLines = extra.dockerfileLines
            }
            if (extra.notExposeAsWebApp) {
                legacyService.notExposeAsWebApp = extra.notExposeAsWebApp
            }
            delete legacyService.caproverExtra
        }

        legacy.dockerCompose.services[name] = legacyService
    }

    return legacy
}

function convertV5toV4(template, legacyStartup, name) {
    const services = {}
    const startupFields = ['command', 'entrypoint']
    const overrideFields = [...startupFields, 'dockerfileLines', 'image']

    if (
        !legacyStartup ||
        typeof legacyStartup !== 'object' ||
        Array.isArray(legacyStartup)
    ) {
        throw new Error(`Invalid caproverLegacyStartup in ${name}`)
    }

    for (const serviceName of Object.keys(legacyStartup)) {
        if (!Object.hasOwn(template.services, serviceName)) {
            throw new Error(`Unknown legacy service ${name}/${serviceName}`)
        }
    }

    for (const [serviceName, service] of Object.entries(template.services)) {
        const legacyService = { ...service }
        const fields = startupFields.filter((field) =>
            Object.hasOwn(service, field)
        )
        const override = legacyStartup[serviceName]
        const label = `${name}/${serviceName}`

        if (!Object.hasOwn(legacyStartup, serviceName)) {
            if (fields.length) {
                throw new Error(`Missing caproverLegacyStartup for ${label}`)
            }
        } else if (override === true) {
            if (fields.length !== 1) {
                throw new Error(`Expected one startup field for ${label}`)
            }
            // Preserve a reviewed legacy command, or rename an entrypoint.
            legacyService.command = service[fields[0]]
            delete legacyService.entrypoint
        } else {
            if (
                !override ||
                typeof override !== 'object' ||
                Array.isArray(override) ||
                Object.keys(override).some(
                    (field) => !overrideFields.includes(field)
                )
            ) {
                throw new Error(`Invalid legacy startup override for ${label}`)
            }

            delete legacyService.command
            delete legacyService.entrypoint
            const { dockerfileLines, image, ...legacyFields } = override

            if (Object.hasOwn(override, 'dockerfileLines')) {
                if (
                    !Array.isArray(dockerfileLines) ||
                    !dockerfileLines.length ||
                    dockerfileLines.some((line) => typeof line !== 'string') ||
                    (Object.hasOwn(override, 'image') &&
                        typeof image !== 'string')
                ) {
                    throw new Error(`Invalid legacy Dockerfile for ${label}`)
                }

                delete legacyService.image
                if (Object.hasOwn(override, 'image')) {
                    legacyService.image = image
                }
                legacyService.caproverExtra = {
                    ...legacyService.caproverExtra,
                    dockerfileLines,
                }
            } else if (Object.hasOwn(override, 'image')) {
                throw new Error(`Legacy image needs a Dockerfile for ${label}`)
            }

            Object.assign(legacyService, legacyFields)
        }
        services[serviceName] = legacyService
    }

    return { ...template, captainVersion: 4, services }
}

function readTemplate(appsDir, filename) {
    return yaml.parse(fs.readFileSync(path.join(appsDir, filename), 'utf-8'))
}

function build() {
    fs.removeSync(distDir)
    fs.ensureDirSync(distDir)

    const appsDir = path.join(publicDir, 'v5', 'apps')
    const logosDir = path.join(publicDir, 'v5', 'logos')
    const filenames = fs.readdirSync(appsDir)
    const appList = []
    const appDetails = []

    for (const filename of filenames) {
        if (!filename.endsWith('.yml')) {
            throw new Error(`All files must end with .yml: ${filename}`)
        }

        console.log(`Building dist for ${filename}`)
        const name = path.basename(filename, '.yml')
        const { caproverLegacyStartup = {}, ...template } = readTemplate(
            appsDir,
            filename
        )

        if (String(template.captainVersion) !== '5') {
            throw new Error(`Expected captainVersion 5 for ${filename}`)
        }

        const v4 = convertV5toV4(template, caproverLegacyStartup, name)

        const legacy = convertV4toV2(v4)
        fs.outputJsonSync(path.join(distDir, 'v5', 'apps', name), template)
        fs.outputJsonSync(path.join(distDir, 'v4', 'apps', name), v4)
        fs.outputJsonSync(path.join(distDir, 'v3', 'apps', name), legacy)
        fs.outputJsonSync(
            path.join(distDir, 'v2', 'apps', name + '.json'),
            legacy
        )

        const metadata = template.caproverOneClickApp
        appList.push(name)
        appDetails.push({
            name,
            displayName:
                metadata.displayName ||
                name.charAt(0).toUpperCase() + name.slice(1),
            description: metadata.description || '',
            isOfficial:
                String(metadata.isOfficial).toLowerCase().trim() === 'true',
            logoUrl: name + '.png',
        })
    }

    for (const version of ['v2', 'v3', 'v4', 'v5']) {
        fs.outputJsonSync(path.join(distDir, version, 'list'), {
            oneClickApps: appDetails,
        })
        fs.copySync(logosDir, path.join(distDir, version, 'logos'))
    }

    fs.outputJsonSync(path.join(distDir, 'v2', 'autoGeneratedList.json'), {
        appList,
        appDetails,
    })
    fs.copySync(path.join(publicDir, 'CNAME'), path.join(distDir, 'CNAME'))
}

try {
    build()
} catch (err) {
    console.error(err)
    process.exit(127)
}
