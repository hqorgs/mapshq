import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { streetIndexContract } from '../search/street-index.contract'

streetIndexContract('MemoryStreetIndex', async () => new MemoryStreetIndex())
